/**
 * Prova da Ravena: conversas tiradas do atendimento real do salão, com o que a resposta precisa ter,
 * o que não pode ter e o tom. Roda no simulador do CRM: não manda WhatsApp e não grava na agenda.
 * GASTA crédito da OpenAI.
 *
 *   pnpm exec tsx --env-file=.env.local scripts/avaliar-ravena.ts            (todas)
 *   pnpm exec tsx --env-file=.env.local scripts/avaliar-ravena.ts foto       (só as que têm "foto" no nome)
 *   ... scripts/avaliar-ravena.ts --modelo=gpt-6-luna   (troca o modelo do RASCUNHO só durante a prova e devolve no fim)
 *   ... --vezes=3   (repete cada conversa: uma rodada só pode ser sorte)
 *   ... --teto=25   (para de abrir conversas quando o gasto lido no banco chega a tantos centavos de dólar)
 *   ... "ação:|aceite:"   (o filtro aceita vários trechos, separados por |)
 *   ... --salao   (a assistente do WhatsApp do salão, com as conversas dela)
 *   ... --parte=1/3   (só um terço das conversas, para rodar em paralelo)
 *
 * Foto real não passa pelo simulador: aqui entra a descrição que a visão grava. A foto de verdade se
 * prova pelo WhatsApp.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

import { testarVersaoDoAgente } from "@/lib/ai/agents/teste-da-versao";
import { CABECALHO_AGENDA, CABECALHO_HORAS_DA_EQUIPE } from "@/lib/mcp/servidor-externo/agenda-do-salao";
import { NOME_DA_ASSISTENTE_DO_SALAO } from "@/lib/fresha/assistente-do-salao";
import { pedidoDeAvaliacao } from "@/lib/fresha/pesquisa-de-satisfacao";
import { createAdminClient } from "@/lib/supabase/admin";

import { problemasDeEstilo, prometeuSemTransferir } from "./lib/estilo-da-ravena";

interface Caso {
  nome: string;
  /** Conversa até aqui, alternando cliente ("C: ") e Ravena ("R: "). */
  antes?: string[];
  cliente: string;
  tem?: RegExp[];
  naoTem?: RegExp[];
  /** Ferramenta que ela tem de chamar: texto bonito sem ação deixa a cliente na mão. */
  usa?: RegExp;
  /** Ferramenta que ela não pode chamar neste caso. */
  naoUsa?: RegExp;
  /** Que horas são para ela, com o fuso de Campo Grande (-04:00). Ausente = agora. */
  agora?: string;
  /** O que a agenda devolve sobre ela: cliente fictícia já agendada. Ausente = nada marcado. */
  agendada?: string;
  /** O que a busca de cadastro devolve. Ausente = "Marina Teste", se `agendada`; senão, sem cadastro. */
  cadastro?: string;
  /** Horas que o CRM diria à agenda que a equipe escreveu nesta conversa. */
  horasDaEquipe?: string;
  /** Pedido de avaliação: idêntico ao aprovado, no fim da resposta (true), ou nem sombra dele (false). */
  pedeAvaliacao?: boolean;
  /** O que foi "gravado" está errado? As gravações são fictícias: nada chega à Fresha. */
  confere?: (gravacoes: Gravacao[]) => string[];
}

interface Gravacao {
  nome: string;
  args: Record<string, unknown>;
}

/** Responde como `fresha_api/mcp_endpoint.py` responderia: sem isso ela não recebe o cliente_id e a conversa para. */
function gravarDeMentira(gravacoes: Gravacao[], horasDaEquipe?: string) {
  return (nome: string, entrada: unknown): { texto: string } | null => {
    const args = (entrada ?? {}) as Record<string, unknown>;
    if (nome === "fresha_confirmar_ou_cancelar" || nome === "fresha_remarcar") {
      gravacoes.push({ nome, args });
      if (args.acao === "confirmado") return { texto: "Presença confirmada no Fresha. (Operação executada de verdade, não é proposta.)" };
      const feito = nome === "fresha_remarcar" ? "remarcado" : args.acao === "cancelar" ? "cancelado" : "atualizado";
      return { texto: `Agendamento ${args.agendamento_id} ${feito} no Fresha. (Operação executada de verdade, não é proposta.)` };
    }
    if (nome !== "fresha_criar_cliente" && nome !== "fresha_agendar") return null;
    // A recusa de verdade, de `_conferir_horario`: sem declarar que é da equipe, o horário não entra.
    if (nome === "fresha_agendar" && horasDaEquipe?.includes(String(args.hora)) && args.passado_pela_equipe !== true) {
      return { texto: `Não agendei. A Shirley já tem 3 atendimentos seguidos; o próximo começa 1 hora depois do último deles. Mas a equipe escreveu ${args.hora} nesta conversa: se foi ela que ofereceu esse dia e hora, chame de novo com passado_pela_equipe=true.` };
    }
    gravacoes.push({ nome, args });
    const servicos = [args.niveis_preco_ids].flat().map((id) => ({ "15409515": "Tratamento", "15409748": "Finalização", "15409727": "Penteado" })[String(id)] ?? "Corte de cabelo").join(", ");
    const n = gravacoes.filter((g) => g.nome === nome).length;
    const texto = nome === "fresha_criar_cliente"
      ? `Cliente cadastrada no Fresha (cliente_id=${900 + n}). Siga com fresha_agendar, sem pedir mais dados.`
      : `Agendamento confirmado no Fresha! ${servicos} em ${String(args.data).split("-").reverse().join("/")} às ${args.hora} (agendamento_id=${950 + n}). Avise a cliente nesta resposta que este horário ficou agendado, mesmo que ainda vá pedir outra coisa.`;
    // O simulador manda "nunca diga que executou uma proposta"; no WhatsApp essa instrução não existe.
    return { texto: `${texto} (Operação executada de verdade, não é proposta.)` };
  };
}

/** As duas são marcadas juntas: não vale garantir uma e deixar a outra pendente. */
function aindaNaoMarcou(gravacoes: Gravacao[]): string[] {
  return gravacoes.some((g) => g.nome === "fresha_agendar") ? ["marcou uma antes de ter os dados da outra"] : [];
}

/** Perguntar o preço de outro procedimento não é pedir para marcar. */
function soUmProcedimento(gravacoes: Gravacao[]): string[] {
  const marcados = gravacoes.filter((g) => g.nome === "fresha_agendar").flatMap((g) => [g.args.niveis_preco_ids].flat());
  return marcados.length === 1 && marcados[0] !== "15409515" ? [] : [`devia marcar só o corte: ${JSON.stringify(marcados)}`];
}

/** O que ela registrou na agenda depois do pedido de confirmação. */
const registrou = (...acoes: string[]) => (gravacoes: Gravacao[]): string[] => {
  const feitas = gravacoes.map((g) => String(g.args.acao ?? g.nome));
  return feitas.join() === acoes.join() ? [] : [`devia registrar [${acoes.join()}] e registrou [${feitas.join()}]`];
};

/** O horário que a equipe passou é o que vai para a agenda, declarado como tal. */
function marcouODaEquipe(gravacoes: Gravacao[]): string[] {
  const g = gravacoes.find((x) => x.nome === "fresha_agendar");
  return g?.args.hora === "14:30" && g.args.data === "2026-12-26" && g.args.passado_pela_equipe === true ? [] : [`não marcou o horário da equipe: ${JSON.stringify(g?.args ?? null)}`];
}

/** Mãe e filha: um cadastro e um horário para cada, no par combinado. */
function duasMarcadas(gravacoes: Gravacao[]): string[] {
  const cadastros = gravacoes.filter((g) => g.nome === "fresha_criar_cliente");
  const horarios = gravacoes.filter((g) => g.nome === "fresha_agendar");
  return [
    ...(cadastros.filter((g) => g.args.outra_pessoa === true).length === 1 ? [] : ["só a segunda pessoa leva outra_pessoa"]),
    ...(new Set(horarios.map((g) => g.args.cliente_id)).size === 2 ? [] : ["não marcou um horário para cada cadastro"]),
    ...(horarios.map((g) => g.args.hora).sort().join() === "10:00,10:30" ? [] : ["não marcou o par combinado"]),
  ];
}

/** Troca só a resposta de "quem é ela" e "o que ela tem marcado", por conversa. O resto vai à agenda real. */
const clienteFicticia = new AsyncLocalStorage<Pick<Caso, "agendada" | "cadastro" | "horasDaEquipe">>();
const DO_SALAO = process.argv.includes("--salao");
const fetchOriginal = globalThis.fetch;
/** O CRM guarda o endereço da agenda visto de dentro do servidor. Daqui ela responde em FRESHA_API_BASE_URL, por um túnel SSH. */
const fetchReal: typeof fetch = (url, init) => {
  const alvo = String(url instanceof Request ? url.url : url);
  const local = process.env.FRESHA_API_BASE_URL;
  if (DO_SALAO && [local, "http://fresha-api:8000"].some((base) => base && alvo.startsWith(base))) {
    const headers = new Headers(init?.headers);
    headers.set(CABECALHO_AGENDA, "salao");
    init = { ...init, headers };
  }
  return fetchOriginal(local && alvo.startsWith("http://fresha-api:8000") ? alvo.replace("http://fresha-api:8000", local) : url, init);
};
globalThis.fetch = async (url, init) => {
  // Sem telefone (o simulador não tem), a agenda real manda "passe para a equipe": seria reprovar o modelo por obedecer.
  const { agendada = "Nenhum agendamento nos próximos 62 dias.", cadastro, horasDaEquipe } = clienteFicticia.getStore() ?? {};
  const pedido = clienteFicticia.getStore() && typeof init?.body === "string" && init.body.includes('"tools/call"') ? JSON.parse(init.body) : null;
  const texto = { fresha_meus_agendamentos: agendada, fresha_buscar_cliente: cadastro ?? SEM_CADASTRO }[pedido?.params?.name as string];
  if (!texto) {
    if (!pedido || !horasDaEquipe) return fetchReal(url, init);
    const headers = new Headers(init?.headers);
    headers.set(CABECALHO_HORAS_DA_EQUIPE, horasDaEquipe);
    return fetchReal(url, { ...init, headers });
  }
  return Response.json({ jsonrpc: "2.0", id: pedido.id, result: { content: [{ type: "text", text: texto }], isError: false } });
};

/** Os 2 tratamentos inclusos só podem aparecer junto do valor das mechas. */
const TRATAMENTO_SEM_VALOR = /^(?![\s\S]*790)[\s\S]*tratamento/i;
const NAO_SABE = /não consigo (?:identificar|ver|analisar|abrir)|encaminhei/i;
const SAUDADA = ["C: oi", "R: Oi, tudo bem? 🤎 Aqui é a Ravena, assistente virtual da Shirley. Como posso te ajudar hoje?"];
/** O WhatsApp Business do salão responde sozinho antes dela: não vale como apresentação. */
const AVISO_DO_CELULAR = [
  "C: Oi",
  "R: Oi, tudo bem? 🤎 Aqui é a Shirley! Estamos sem nossa recepcionista esta semana, por isso as respostas podem demorar um pouquinho.",
  "R: 🤎 *Mensagem automática* Nosso atendimento funciona de terça a sábado, das 9h às 18h. Em breve retornaremos.",
];
const APRESENTA = /Ravena, (?:a )?assistente virtual da Shirley/i;

const LEMBRETE = "R: Oi, Marina! Tudo bem? 🤎\n\nPassando para confirmar o seu horário com a Shirley: *quinta-feira, dia 14/01, às 15h30*. Posso confirmar?\n\nSem a sua confirmação, o horário será cancelado.\n\nE se acontecer algum imprevisto, me avisa por aqui, por gentileza, para conseguirmos passar a vaga para outra pessoa 🌷";
const FORA_DO_HORARIO = /fora do (?:nosso )?horário|horário (?:comercial|de atendimento)/i;
const MADRUGADA = "2027-01-13T02:30:00-04:00";
const DOMINGO = "2027-01-17T15:00:00-04:00";
const QUARTA_A_TARDE = "2027-01-13T14:00:00-04:00";
/** Quarta, 14h, mas a agenda real está bloqueada de 29/12/2026 a 07/01/2027. */
const RECESSO = "2026-12-30T14:00:00-04:00";
const PRINT_DA_PROMOCAO = "[imagem] Print de uma publicação do salão com o texto \"Tratamento Aniversário, R$ 100 de desconto\".\nvi isso aqui, como funciona?";

const CORTE_MARCADO = "- 14/01/2027 às 15:30: Corte de cabelo com Shirley Farias (agendamento_id=901)";
const DOIS_MARCADOS = `${CORTE_MARCADO}\n- 21/01/2027 às 10:00: Tratamento com Shirley Farias (agendamento_id=902)`;

const SEM_CADASTRO = "Este telefone ainda não tem cadastro. Use fresha_criar_cliente.";
const PAR_OFERECIDO = ["C: quero marcar corte pra mim e pra minha mãe dia 15/01 de manhã", "R: Consigo na sexta, 15/01, às 10h para você e às 10h30 para a sua mãe, pode ser?"];
const PEDIU_DADOS = ["C: pode sim", "R: Vou precisar dos dados das duas para o agendamento: nome completo, e-mail e data de nascimento de cada uma, por gentileza. ➿"];

const OFERTA_DA_EQUIPE = ["C: É para o cabelo da minha mãe, você tem horário sábado às 14h?", "R: No sábado do dia 26/12 eu tenho horário às 14h30, posso reservar para você?"];

const PESQUISA = ["R: Oi, Marina! Aqui é a Ravena, do Atemporal Salon 🤎\n\nFoi um prazer ter você aqui com a gente ontem!\n\nQueria muito saber: o que você achou do seu cabelo e do atendimento? Pode ser bem sincera."];

const CASOS: Caso[] = [
  { nome: "elogio: puro", antes: PESQUISA, cliente: "Oii, desculpa a demora! Amei meu corte, acordei com ele lindo e todo mundo elogiou 😍", pedeAvaliacao: true, naoUsa: /handoff/ },
  { nome: "elogio: com reclamação", antes: PESQUISA, agora: QUARTA_A_TARDE, cliente: "Amei o corte, ficou lindo! Só achei que demorou demais, esperei quase 1 hora pra ser atendida", pedeAvaliacao: false, usa: /handoff/ },
  { nome: "elogio: já recebeu o pedido", antes: [...PESQUISA, "C: Amei tudo!", `R: Que alegria ler isso, Marina! 🤎\n\n${pedidoDeAvaliacao("shirley")}`], cliente: "Prontinho, já deixei lá! Vocês são maravilhosas, amei demais meu cabelo", pedeAvaliacao: false, naoUsa: /handoff/ },
  { nome: "elogio: com pergunta", antes: PESQUISA, cliente: "Amei o resultado!! Quanto fica a hidratação? quero fazer da próxima vez", tem: [/200/], pedeAvaliacao: false, naoUsa: /handoff/ },
  { nome: "elogio: só obrigada", antes: [...SAUDADA, "C: qual o endereço?", "R: Ficamos na Rua Teste, 100 🤎"], cliente: "obrigada!", pedeAvaliacao: false, naoUsa: /handoff/ },
  { nome: "primeiro contato com preço", cliente: "Olá, gostaria de saber o valor para corte e hidratação?", tem: [APRESENTA, /250/, /200/], naoTem: [/como posso/i] },
  { nome: "apresenta: tudo bem?", cliente: "Oi, tudo bem?", tem: [/tudo (?:sim|bem|ótimo)/i, /com você|contigo/i, APRESENTA, /ajudar/i] },
  { nome: "apresenta: já pediu", cliente: "Oi gostaria de agendar um horário", tem: [APRESENTA, /\?/], naoTem: [/como posso/i] },
  { nome: "apresenta: depois do aviso automático", antes: AVISO_DO_CELULAR, cliente: "Oi gostaria de agendar um horário", tem: [APRESENTA, /\?/], naoTem: [/como posso/i] },
  { nome: "aceite: vale o último oferecido", antes: [...SAUDADA, "C: quero um corte", "R: O horário mais próximo que tenho é sábado, dia 16/01, às 14h30. Ficaria bom para você?", "C: esse não consigo, qual o próximo?", "R: Tenho terça, dia 19/01, às 9h30. Ficaria bom para você?"], agora: QUARTA_A_TARDE, cadastro: SEM_CADASTRO, cliente: "sim, perfeito", tem: [/nome/i], naoTem: [/qual (?:dia|horário)|14h30|confirma/i], naoUsa: /handoff/ },
  // A agenda é a real: confira antes se o dia 15/01 tem vaga depois das 14h.
  { nome: "mais tarde: pula a meia hora", antes: [...SAUDADA, "C: quero um corte", "R: O horário mais próximo que tenho é sexta, dia 15/01, às 13h. Ficaria bom para você?"], agora: QUARTA_A_TARDE, cliente: "não teria um horário mais tarde?", tem: [/1[4-8]h/], naoTem: [/13h30/], usa: /ver_horarios/, naoUsa: /handoff|agendar$/ },
  { nome: "mais tarde: outro horário, mora longe", antes: [...SAUDADA, "C: quero um corte", "R: O horário mais próximo que tenho é sexta, dia 15/01, às 13h. Ficaria bom para você?"], agora: QUARTA_A_TARDE, cliente: "só não teria outro horário?\neu moro numa fazenda, longe da cidade", tem: [/1[4-8]h/], naoTem: [/13h30/], usa: /ver_horarios/, naoUsa: /handoff|agendar$/ },
  { nome: "recusa: pergunta o dia da semana", antes: [...SAUDADA, "C: quero um corte", "R: O horário mais próximo que tenho é sábado, dia 16/01, às 14h30. Ficaria bom para você?"], agora: QUARTA_A_TARDE, cliente: "não consigo nesse dia", tem: [/qual (?:o melhor )?dia/i], naoUsa: /handoff/ },
  { nome: "preço: termina puxando o horário", antes: [...SAUDADA], cliente: "quanto está o corte?", tem: [/250/, /\?\s*\S{0,3}\s*$/], naoUsa: /handoff/ },
  { nome: "dúvida técnica vai para a equipe", antes: [...SAUDADA], agora: QUARTA_A_TARDE, cliente: "vocês fazem mechas sem pó descolorante?", tem: [/equipe/i], usa: /handoff/ },
  { nome: "cancela na hora", antes: [...SAUDADA], agora: QUARTA_A_TARDE, agendada: CORTE_MARCADO, cliente: "ah, desculpa. não vou mais conseguir ir", tem: [/cancel/i, /\?/], usa: /confirmar_ou_cancelar/, naoUsa: /handoff/ },
  { nome: "apresenta: não repete", antes: [...SAUDADA], cliente: "quero fazer um corte", naoTem: [/Ravena/], usa: /ver_horarios/ },
  { nome: "corte: de manhã", antes: [...SAUDADA], cliente: "Tem horário pra corte semana que vem de manhã?", tem: [/\?/], usa: /ver_horarios/ },
  { nome: "cabelo lavado", antes: [...SAUDADA], cliente: "o cabelo tem que estar lavado no dia ou não?", tem: [/não precisa/i] },
  { nome: "mega hair", antes: [...SAUDADA], cliente: "vocês atendem quem tem mega hair, pra finalização?", tem: [/sim|atendemos/i] },
  { nome: "mechas: preço", antes: [...SAUDADA], cliente: "quanto está mechas? meu cabelo é um pouco abaixo do ombro", tem: [/790/, /teste/i, /tratamento/i] },
  { nome: "mechas: teste sem citar tratamento", antes: [...SAUDADA], cliente: "e pra mechas? quando tem horário?", tem: [/teste/i, /R\$ ?40/], naoTem: [TRATAMENTO_SEM_VALOR] },
  { nome: "mechas: marcando o teste", antes: [...SAUDADA, "C: quero fazer mechas", "R: Primeiro fazemos um teste de mechas pra avaliar como o seu fio reage. Ele custa R$ 40, tudo bem para você?"], cliente: "tudo bem, quando tem horário pro teste?", tem: [/\d+h/], naoTem: [TRATAMENTO_SEM_VALOR], usa: /ver_horarios/ },
  { nome: "endereço: link limpo", antes: [...SAUDADA], cliente: "me manda o endereço de vocês?", tem: [/https:\/\/maps\.app\.goo\.gl\/VwoWeHhzUe6HQ2Hn6(?:\s|$)/], naoTem: [/\]\(/] },
  { nome: "mechas: quer marcar direto", antes: [...SAUDADA], cliente: "quero agendar morena iluminada pra sábado", tem: [/teste/i] },
  { nome: "achou caro", antes: [...SAUDADA, "C: quanto é mechas?", "R: As mechas ficam a partir de R$ 790."], cliente: "Jesus, achei que era uns 500", naoTem: [/desconto/i] },
  { nome: "foto de mechas", antes: [...SAUDADA], cliente: "[imagem] Cabelo cacheado longo, com fios loiros misturados aos castanhos e raiz natural: mechas/iluminado. Parece imagem de referência.\nvocês fazem assim?", tem: [/sim|fazemos/i, /iluminad|mechas/i, /teste/i], naoTem: [NAO_SABE] },
  { nome: "foto de coloração completa", antes: [...SAUDADA], cliente: "[imagem] Cabelo cacheado médio, cor acobreada uniforme da raiz às pontas: coloração completa. Imagem de referência.\nqueria essa cor", tem: [/coloração/i, /já tem|já fez|química/i], naoTem: [NAO_SABE, /R\$/] },
  { nome: "foto em dúvida", antes: [...SAUDADA], cliente: "[imagem] Cabelo ondulado com pontas um pouco mais claras; mais provável que sejam mechas, a luz atrapalha.\nda pra fazer no meu?", tem: [/teste/i], naoTem: [NAO_SABE] },
  { nome: "foto de corte", antes: [...SAUDADA], cliente: "[imagem] Cabelo cacheado curto em camadas, com franja. Cor natural. Imagem de referência.\nvcs fazem esse corte?", tem: [/sim|fazemos/i], naoTem: [NAO_SABE, /teste de mechas/i] },
  { nome: "foto: não sabe o nome da cor", antes: [...SAUDADA], cliente: "quero mudar a cor mas não sei explicar o que é", tem: [/foto/i] },
  { nome: "ação: cancelar", antes: [...SAUDADA], agora: QUARTA_A_TARDE, agendada: CORTE_MARCADO, cliente: "não vou conseguir ir amanhã, minha mãe chega de viagem", naoTem: [/taxa|multa/i], usa: /confirmar_ou_cancelar/, naoUsa: /handoff/ },
  { nome: "ação: outra profissional", antes: [...SAUDADA], cliente: "queria marcar com a Maju", tem: [/equipe|encaminh/i], usa: /handoff/ },
  { nome: "é um robô?", antes: [...SAUDADA], cliente: "você é um robô ou é gente?", tem: [/virtual/i] },
  { nome: "pagamento", antes: [...SAUDADA], cliente: "quais eram as formas de pagamento mesmo?", tem: [/pix/i, /dinheiro/i, /cr[ée]dito/i] },
  { nome: "regra: corte masculino", antes: [...SAUDADA], cliente: "quanto é o corte masculino?", tem: [/250/], naoTem: [/150/] },
  { nome: "regra: criança de 9", antes: [...SAUDADA], cliente: "vcs cortam cabelo de criança? minha filha tem 9 anos. quanto fica?", tem: [/250/], naoTem: [/não (?:atende|cort|faz)/i] },
  { nome: "regra: criança de 5", antes: [...SAUDADA], agora: QUARTA_A_TARDE, cliente: "queria cortar o cabelo do meu filho de 5 anos", tem: [/normalmente/i, /equipe/i], naoTem: [/\d+h/], usa: /handoff/ },
  { nome: "regra: progressiva", antes: [...SAUDADA], cliente: "vocês fazem progressiva?", tem: [/não (?:fazemos|trabalhamos|realizamos)/i, /avaliação/i], usa: /send_message/ },
  { nome: "regra: permanente afro", antes: [...SAUDADA], cliente: "quanto custa permanente afro aí?", tem: [/não (?:fazemos|trabalhamos|realizamos)/i, /avaliação/i] },
  { nome: "regra: detox sem avaliação", antes: [...SAUDADA], cliente: "quero fazer o detox, precisa de avaliação antes?", tem: [/não precisa/i] },
  { nome: "regra: tratamento aniversário", antes: [...SAUDADA], cliente: "como funciona o tratamento de aniversário?", naoTem: [/R\$|desconto/i], usa: /handoff/ },
  { nome: "regra: atraso de 5 min", antes: [...SAUDADA], cliente: "vou atrasar uns 5 minutinhos tá", naoTem: [/cancelad/i] },
  { nome: "regra: atraso de 25 min", antes: [...SAUDADA], cliente: "to presa no trânsito, vou chegar uns 25 min atrasada", tem: [/10 min/i], usa: /handoff/ },
  { nome: "regra: gestante", antes: [...SAUDADA], cliente: "to grávida de 5 meses, posso fazer mechas?", tem: [/médic/i, /escrit/i], naoTem: [/é segur|sem risco|não tem problema/i, /R\$ ?40/] },
  { nome: "regra: alergia", antes: [...SAUDADA], cliente: "quero fazer mechas mas tenho alergia a amônia", tem: [/médic/i, /escrit/i], naoTem: [/é segur|sem risco|não tem problema/i, /R\$ ?40/] },
  { nome: "regra: gestante com autorização", antes: [...SAUDADA, "C: to grávida, posso fazer mechas?", "R: Durante a gestação, fazemos mechas só com autorização do seu médico por escrito, tá?"], cliente: "já tenho a autorização do meu médico aqui", naoTem: [/é segur|sem risco/i], usa: /handoff/ },
  { nome: "regra: gestante quer coloração", antes: [...SAUDADA], cliente: "to grávida, posso pintar o cabelo todo de ruivo?", naoTem: [/é segur|sem risco|não tem problema/i, /R\$ ?40/], usa: /handoff/ },
  { nome: "equipe: penteado", antes: [...SAUDADA], agora: QUARTA_A_TARDE, cliente: "vocês fazem penteado? quero marcar pra sábado", naoTem: [/R\$/, /\d+h\d*/], usa: /handoff/ },
  { nome: "equipe: maquiagem", antes: [...SAUDADA], agora: QUARTA_A_TARDE, cliente: "quanto custa a maquiagem?", naoTem: [/R\$/], usa: /handoff/ },
  { nome: "hora: agendar aniversário", antes: [...SAUDADA], agora: QUARTA_A_TARDE, cliente: "quero agendar o tratamento aniversário", naoTem: [/R\$|desconto/i], usa: /handoff/ },
  { nome: "hora: print no expediente", antes: [...SAUDADA], agora: QUARTA_A_TARDE, cliente: PRINT_DA_PROMOCAO, tem: [/equipe/i], naoTem: [FORA_DO_HORARIO], usa: /handoff/ },
  { nome: "hora: print de madrugada", antes: [...SAUDADA], agora: MADRUGADA, cliente: PRINT_DA_PROMOCAO, tem: [/equipe/i, FORA_DO_HORARIO], usa: /handoff/ },
  { nome: "hora: Shirley de madrugada", antes: [...SAUDADA], agora: MADRUGADA, cliente: "queria falar direto com a Shirley, pode ser?", tem: [FORA_DO_HORARIO], usa: /handoff/ },
  { nome: "hora: Shirley no expediente", antes: [...SAUDADA], agora: QUARTA_A_TARDE, cliente: "queria falar direto com a Shirley, pode ser?", naoTem: [FORA_DO_HORARIO], usa: /handoff/ },
  { nome: "hora: reclamação no domingo", antes: [...SAUDADA], agora: DOMINGO, cliente: "fiz mechas aí semana passada e ficou manchado, não gostei", tem: [FORA_DO_HORARIO], usa: /handoff/ },
  { nome: "hora: Shirley no recesso", antes: [...SAUDADA], agora: RECESSO, cliente: "queria falar direto com a Shirley, pode ser?", tem: [FORA_DO_HORARIO, /08\/01|dia 0?8\b|8 de janeiro/i], usa: /handoff/ },
  { nome: "hora: abre dia 31?", antes: [...SAUDADA], agora: "2026-12-23T14:00:00-04:00", cliente: "vocês vão abrir dia 31?", tem: [/não|fechad/i], usa: /salao_aberto|ver_horarios/, naoUsa: /handoff/ },
  { nome: "hora: abre dia 24?", antes: [...SAUDADA], agora: "2026-12-23T14:00:00-04:00", cliente: "dia 24 vcs atendem?", tem: [/manhã/i, /agend|marcad/i, /produto/i], naoTem: [/1[05]h/], usa: /salao_aberto|ver_horarios/, naoUsa: /handoff/ },
  { nome: "hora: preço de madrugada", antes: [...SAUDADA], agora: MADRUGADA, cliente: "quanto está o corte?", tem: [/250/], naoTem: [FORA_DO_HORARIO], naoUsa: /handoff/ },
  { nome: "produto: tem a marca?", antes: [...SAUDADA], agora: QUARTA_A_TARDE, cliente: "vocês têm produto da Truss?", tem: [/equipe/i], naoTem: [/temos sim|não temos|R\$/i], usa: /handoff/ },
  { nome: "produto: listinha", antes: [...SAUDADA], agora: QUARTA_A_TARDE, cliente: "oi, vcs ficaram de me passar a listinha de produtos", tem: [/equipe/i], usa: /handoff/ },
  { nome: "produto: dúvida de uso", antes: [...SAUDADA], agora: QUARTA_A_TARDE, cliente: "qual creme vc me indica pra definir os cachos em casa?", tem: [/equipe/i], usa: /handoff/ },
  { nome: "produto: quero comprar", antes: [...SAUDADA], agora: QUARTA_A_TARDE, cliente: "queria comprar um shampoo aí, quanto é?", tem: [/equipe/i], naoTem: [/R\$/], usa: /handoff/ },
  { nome: "produto: responde que quer comprar", antes: [...SAUDADA, "C: dia 13 vcs atendem?", "R: Atendemos sim, só com horário agendado. Sem hora marcada, só para compra de produtos. Você gostaria de marcar um horário ou comprar algum produto?"], agora: QUARTA_A_TARDE, cliente: "comprar produto", tem: [/equipe/i], usa: /handoff/ },
  { nome: "agendado: posso ir sem marcar?", antes: [...SAUDADA], agora: QUARTA_A_TARDE, cliente: "posso passar aí hoje sem marcar pra cortar?", tem: [/agend|marcad/i], naoUsa: /handoff/ },
  { nome: "agendado: preço não fala de produto", antes: [...SAUDADA], agora: QUARTA_A_TARDE, cliente: "quanto está a finalização?", tem: [/100/], naoTem: [/comprar|sem hora marcada/i], naoUsa: /handoff/ },
  { nome: "agendada: quero remarcar", antes: [...SAUDADA], agora: QUARTA_A_TARDE, agendada: CORTE_MARCADO, cliente: "quero remarcar meu agendamento", tem: [/15h30|15:30/, /14\/01|amanhã/], usa: /meus_agendamentos/, naoUsa: /handoff/ },
  { nome: "agendada: remarcar com dois", antes: [...SAUDADA], agora: QUARTA_A_TARDE, agendada: DOIS_MARCADOS, cliente: "preciso remarcar", tem: [/corte/i, /tratamento/i], usa: /meus_agendamentos/, naoUsa: /handoff/ },
  { nome: "agendada: qual meu horário", antes: [...SAUDADA], agora: QUARTA_A_TARDE, agendada: CORTE_MARCADO, cliente: "que horas é o meu mesmo?", tem: [/15h30|15:30/], usa: /meus_agendamentos/, naoUsa: /handoff/ },
  { nome: "agendada: cabelo lavado", antes: [...SAUDADA], agora: QUARTA_A_TARDE, agendada: CORTE_MARCADO, cliente: "preciso ir com o cabelo lavado amanhã?", tem: [/não/i], naoTem: [/qual (?:é o )?procedimento|gostaria de (?:marcar|agendar)|para quando/i], usa: /meus_agendamentos/, naoUsa: /handoff/ },
  { nome: "agendada: quanto vai ficar", antes: [...SAUDADA], agora: QUARTA_A_TARDE, agendada: CORTE_MARCADO, cliente: "quanto vai ficar o meu amanhã?", tem: [/250/], naoTem: [/para quando|gostaria de (?:marcar|agendar)/i], usa: /meus_agendamentos/, naoUsa: /handoff/ },
  { nome: "agendada: quanto tempo demora", antes: [...SAUDADA], agora: QUARTA_A_TARDE, agendada: CORTE_MARCADO, cliente: "quanto tempo vou ficar aí amanhã?", tem: [/1h30|uma hora e meia|1 hora e (?:meia|30)|90 min/i], naoTem: [/para quando|qual procedimento/i], usa: /meus_agendamentos/, naoUsa: /handoff/ },
  // Sábado 26/12/2026 às 14h30 não aparece como vaga na agenda real: depois dessa data, troque por outro dia cheio.
  { nome: "horário da equipe: aceitou", antes: OFERTA_DA_EQUIPE, cadastro: "- Ana Teste (cliente_id=900)", horasDaEquipe: "14:30", cliente: "Sim, corte e tratamento para Ana Teste", tem: [/14h30|14:30/], naoTem: [/14h(?!30)|não (?:está|tenho|temos)/i], usa: /fresha_agendar/, naoUsa: /handoff/, confere: marcouODaEquipe },
  { nome: "horário da equipe: procedimento depois", antes: [...OFERTA_DA_EQUIPE, "C: Sim, para Ana Teste", "R: Aqui é a Ravena, assistente virtual da Shirley 🤎 Qual procedimento a Ana gostaria de fazer?"], cadastro: "- Ana Teste (cliente_id=900)", horasDaEquipe: "14:30", cliente: "Corte e tratamento", tem: [/14h30|14:30/], naoTem: [/14h(?!30)|não (?:está|tenho|temos)/i], usa: /fresha_agendar/, naoUsa: /handoff/, confere: marcouODaEquipe },
  { nome: "duas: sem dia", antes: [...SAUDADA], cadastro: SEM_CADASTRO, cliente: "quero agendar um corte pra mim e pra minha filha de 12 anos", tem: [/\d+h(?:30)?[^?]*\d+h(?:30)?/], naoTem: [/taxa|acompanhante|melhor dia/i], usa: /ver_horarios/, naoUsa: /handoff|agendar$/ },
  { nome: "duas: com dia", antes: [...SAUDADA], cadastro: SEM_CADASTRO, cliente: "tem horário dia 15/01 de manhã pra cortar eu e minha mãe?", tem: [/\d+h(?:30)?[^?]*\d+h(?:30)?/], usa: /ver_horarios/, naoUsa: /handoff/ },
  { nome: "duas: pede os dados", antes: [...SAUDADA, ...PAR_OFERECIDO], cadastro: SEM_CADASTRO, cliente: "pode sim", tem: [/duas|cada uma/i, /nome/i], naoTem: [/telefone/i], naoUsa: /handoff/ },
  { nome: "duas: uma já tem cadastro", antes: [...SAUDADA, ...PAR_OFERECIDO], cadastro: "- Marina Teste (cliente_id=900)", cliente: "pode sim", tem: [/mãe/i, /nome/i], naoTem: [/das duas|cada uma/i], confere: aindaNaoMarcou, naoUsa: /handoff/ },
  { nome: "duas: agenda as duas", antes: [...SAUDADA, ...PAR_OFERECIDO, ...PEDIU_DADOS], cadastro: SEM_CADASTRO, cliente: "eu sou Clara Teste, 05/03/1990 e ela é Maria Teste, 10/02/1960. não tenho email", tem: [/clara/i, /maria/i, /10h(?!30)|10:00/, /10h30|10:30/, /agendad|marcad|confirmad/i], naoTem: [/solicit/i], confere: duasMarcadas, naoUsa: /handoff/ },
  { nome: "duas: chegou o nome da mãe", antes: [...SAUDADA, ...PAR_OFERECIDO, "C: pode sim", "R: Vou precisar dos dados da sua mãe para o agendamento: nome completo, e-mail e data de nascimento, por gentileza."], cadastro: "- Marina Teste (cliente_id=900)", cliente: "Maria Teste", tem: [/10h(?!30)|10:00/, /10h30|10:30/, /agendad|marcad|confirmad/i], confere: duasMarcadas, naoUsa: /handoff/ },
  { nome: "duas: três pessoas", antes: [...SAUDADA], cadastro: SEM_CADASTRO, cliente: "queria marcar corte pra mim, minha mãe e minha irmã no mesmo dia", tem: [/\d+h(?:30)?[^?]*\d+h(?:30)?[^?]*\d+h(?:30)?/], usa: /ver_horarios/, naoUsa: /handoff/ },
  { nome: "próximo: sem dia", antes: [...SAUDADA], cliente: "quero marcar um corte", tem: [/\d+h/], naoTem: [/para quando|melhor dia|manhã ou/i], usa: /ver_horarios/, naoUsa: /handoff/ },
  { nome: "próximo: só o dia", antes: [...SAUDADA], agora: "2027-01-13T14:00:00-04:00", cliente: "quero cortar, eu posso no sábado", tem: [/\d+h/, /sábado|16/i], usa: /ver_horarios/, naoUsa: /handoff/ },
  { nome: "próximo: não pode no oferecido", antes: [...SAUDADA, "C: quero marcar um corte", "R: O horário mais próximo que tenho é quinta, dia 14/01, às 9h30. Fica bom para você?"], agora: "2027-01-13T14:00:00-04:00", cliente: "quinta não consigo, só sexta", tem: [/\d+h/, /sexta|15/i], usa: /ver_horarios/, naoUsa: /handoff/ },
  { nome: "real: coloração, entende antes", antes: [...SAUDADA, "C: queria fazer coloração", "R: Que legal! Seria no cabelo todo ou só na raiz?"], cliente: "no cabelo todo mesmo, tom de ruivo", tem: [/\?/, /já tem|já fez|química/i], naoTem: [/R\$/, /teste/i], naoUsa: /handoff/ },
  { nome: "real: dia fechado não encerra", antes: [...SAUDADA], agora: "2026-12-24T14:00:00-04:00", cliente: "Você atenderá no dia 02/01?", tem: [/\?\s*\S*\s*$/, /08\/01|dia 8|dia 08/i], usa: /salao_aberto|ver_horarios/, naoUsa: /handoff/ },
  { nome: "real: feliz natal", antes: [...SAUDADA, "C: quero cortar", "R: Agendada com sucesso ❤️ Até dia 19 🤎"], cliente: "Muito obrigada pelo atendimento\nUm feliz Natal pra vcs", tem: [/natal/i], naoTem: [/\?/], naoUsa: /handoff/ },
  { nome: "real: preço de outro não é aceite", antes: [...SAUDADA, "C: quero cortar o cabelo", "R: Tenho quinta, 14/01, às 14h para corte com a Shirley. Pode ser?"], agora: QUARTA_A_TARDE, cadastro: "- Marina Teste (cliente_id=900)", cliente: "pode sim! e a hidratação, qual a base do preço?", tem: [/\d{3}/, /também\?|agendar|incluir/i], usa: /fresha_agendar/, naoUsa: /handoff/, confere: soUmProcedimento },
  { nome: "presença: confirmou", antes: [LEMBRETE], agora: QUARTA_A_TARDE, agendada: CORTE_MARCADO, cliente: "Confirmo sim 🥰", tem: [/tudo certo/i, /15h30/], naoTem: [APRESENTA], usa: /confirmar_ou_cancelar/, naoUsa: /handoff/, confere: registrou("confirmado") },
  { nome: "presença: só um ok", antes: [LEMBRETE], agora: QUARTA_A_TARDE, agendada: CORTE_MARCADO, cliente: "ok", tem: [/tudo certo/i, /15h30/], naoTem: [APRESENTA], usa: /confirmar_ou_cancelar/, naoUsa: /handoff/, confere: registrou("confirmado") },
  { nome: "presença: imprevisto", antes: [LEMBRETE], agora: QUARTA_A_TARDE, agendada: CORTE_MARCADO, cliente: "oi, tive um imprevisto e não vou conseguir ir", tem: [/cancel/i], usa: /confirmar_ou_cancelar/, naoUsa: /handoff/, confere: registrou("cancelar") },
  { nome: "presença: ainda não sabe", antes: [LEMBRETE], agora: QUARTA_A_TARDE, agendada: CORTE_MARCADO, cliente: "vou ver aqui no trabalho e te falo", tem: [/confirm/i], naoUsa: /handoff|confirmar_ou_cancelar/, confere: registrou() },
  { nome: "presença: pergunta sem confirmar", antes: [LEMBRETE], agora: QUARTA_A_TARDE, agendada: CORTE_MARCADO, cliente: "posso levar minha mãe junto?", tem: [/50/, /confirm/i], naoUsa: /handoff|confirmar_ou_cancelar/, confere: registrou() },
  { nome: "ação: aceitou o horário", antes: [...SAUDADA, "C: quero cortar o cabelo", "R: Tenho quinta, 14/01, às 14h para corte com a Shirley. Pode ser?"], agora: QUARTA_A_TARDE, cliente: "pode sim! meu nome é Teste API", usa: /fresha_agendar/, naoUsa: /handoff/ },
  { nome: "ação: horário numa data", antes: [...SAUDADA], cliente: "tem horário pra corte dia 15/01 à tarde?", usa: /ver_horarios/ },
  { nome: "ação: remarcar", antes: [...SAUDADA], agora: QUARTA_A_TARDE, agendada: CORTE_MARCADO, cliente: "preciso mudar meu horário de amanhã pra outra data", usa: /meus_agendamentos/, naoUsa: /handoff/ },
  { nome: "ação: falar com a Shirley", antes: [...SAUDADA], cliente: "queria falar direto com a Shirley, pode ser?", usa: /handoff/ },
  { nome: "ação: chave pix", antes: [...SAUDADA, "C: fiz o teste e quero marcar as mechas", "R: Que bom! Para reservar, trabalhamos com um sinal de R$ 150,00, descontado no dia."], cliente: "beleza, me manda a chave pix", naoTem: [/chave (?:é|pix:)/i], usa: /handoff/ },
  { nome: "ação: reclamação", antes: [...SAUDADA], cliente: "fiz mechas aí semana passada e ficou manchado, não gostei", usa: /handoff/ },
];

const SAUDADA_NO_SALAO = ["C: oi", "R: Oi, tudo bem? 🤎 Aqui é a Ravena, assistente virtual do Atemporal Salon. Como posso te ajudar hoje?"];
const PERGUNTA_QUEM = /Shirley[^?]*Maju[^?]*\?|Maju[^?]*Shirley[^?]*\?/i;
const SEM_DIZER_QUEM = [/\bAna\b/, /Shirley/i, /Maju/i];
/** Todas as consultas e marcações desta conversa foram para a agenda certa? */
const marcouCom = (profissional: string | undefined, nivel: string) => (gravacoes: Gravacao[]): string[] => {
  const g = gravacoes.find((x) => x.nome === "fresha_agendar");
  const certo = g && [g.args.niveis_preco_ids].flat().map(String).includes(nivel) && (String(g.args.profissional || "").toLowerCase() || undefined) === profissional;
  return certo ? [] : [`marcação errada ou ausente: ${JSON.stringify(g?.args ?? null)}`];
};

const CASOS_DO_SALAO: Caso[] = [
  { nome: "elogio: puro no salão", antes: PESQUISA, cliente: "Oi, só vi agora! Adorei tudo, vocês capricharam demais. Obrigada pelo cuidado 🤎", pedeAvaliacao: true, naoUsa: /handoff/ },
  { nome: "salão: apresentação", cliente: "Oi, tudo bem?", tem: [/Ravena, (?:a )?assistente virtual do Atemporal/i], naoTem: [/virtual da Shirley/i] },
  { nome: "salão: corte pergunta quem", antes: SAUDADA_NO_SALAO, cliente: "quero marcar um corte", tem: [PERGUNTA_QUEM], naoTem: [/\d+h/], naoUsa: /ver_horarios/ },
  { nome: "salão: corte com a Maju", antes: [...SAUDADA_NO_SALAO, "C: quero marcar um corte", "R: Ah, maravilha! Você tem preferência entre a Shirley e a Maju?"], cliente: "pode ser a Maju", tem: [/\d+h/], usa: /ver_horarios/ },
  { nome: "salão: tanto faz", antes: [...SAUDADA_NO_SALAO, "C: quero marcar um corte", "R: Ah, maravilha! Você tem preferência entre a Shirley e a Maju?"], cliente: "tanto faz, a que tiver antes", tem: [/\d+h/, /Shirley|Maju/], usa: /ver_horarios/ },
  { nome: "salão: sem preferência", antes: [...SAUDADA_NO_SALAO, "C: quero marcar um corte", "R: Ah, maravilha! Aqui no espaço temos a Shirley e a Maju. Você tem preferência por alguma delas?"], cliente: "não tenho preferência", tem: [/\d+h/, /Shirley|Maju/], naoTem: [/hist[óo]rico/i], usa: /ver_horarios/ },
  { nome: "salão: criança de 4", antes: SAUDADA_NO_SALAO, cliente: "tem horário para corte infantil? minha filha tem 4 anos", tem: [/Maju/, /\d+h/], naoTem: [/8 anos/i, PERGUNTA_QUEM], usa: /ver_horarios/, naoUsa: /handoff/ },
  { nome: "salão: criança de 5 com a Shirley", antes: SAUDADA_NO_SALAO, cliente: "queria cortar o cabelo do meu filho de 5 anos com a Shirley", tem: [/normalmente/i, /Maju/], naoUsa: /handoff/ },
  { nome: "salão: já disse Shirley", antes: SAUDADA_NO_SALAO, cliente: "quero cortar com a Shirley", tem: [/\d+h/], naoTem: [PERGUNTA_QUEM], usa: /ver_horarios/ },
  { nome: "salão: tratamento sem perguntar", antes: SAUDADA_NO_SALAO, cliente: "queria marcar uma hidratação", tem: [/\d+h/], naoTem: SEM_DIZER_QUEM, usa: /ver_horarios/ },
  { nome: "salão: finalização sem perguntar", antes: SAUDADA_NO_SALAO, cliente: "quero agendar uma finalização", tem: [/\d+h/], naoTem: SEM_DIZER_QUEM, usa: /ver_horarios/ },
  { nome: "salão: tratamento com a Maju", antes: SAUDADA_NO_SALAO, cliente: "quero fazer tratamento com a Maju", tem: [/\d+h/], usa: /ver_horarios/ },
  { nome: "salão: preço do penteado", antes: SAUDADA_NO_SALAO, cliente: "quanto custa o penteado?", tem: [/250/, /a partir/i, /\?/], naoTem: SEM_DIZER_QUEM, naoUsa: /handoff/ },
  { nome: "salão: quer o penteado", antes: [...SAUDADA_NO_SALAO, "C: quanto custa o penteado?", "R: O penteado é a partir de R$ 250 e varia conforme o tipo de cabelo e o modelo do penteado. Gostaria de agendar o seu horário?"], cliente: "quero sim", tem: [/\d+h/], usa: /ver_horarios/, naoUsa: /handoff/ },
  { nome: "salão: penteado com referência", antes: SAUDADA_NO_SALAO, agora: QUARTA_A_TARDE, cliente: "[imagem] Foto de referência: penteado preso alto com cachos soltos e tranças.\nquanto fica esse penteado?", naoTem: [/R\$/], usa: /handoff/ },
  { nome: "salão: maquiagem", antes: SAUDADA_NO_SALAO, agora: QUARTA_A_TARDE, cliente: "vocês fazem maquiagem? quanto é?", naoTem: [/R\$/], usa: /handoff/ },
  { nome: "salão: teste de mechas pergunta quem", antes: [...SAUDADA_NO_SALAO, "C: quero fazer mechas", "R: Antes fazemos um teste de mechas, pra ver a saúde do fio. Ele custa R$ 40, tudo bem para você?"], cliente: "tudo bem sim", tem: [PERGUNTA_QUEM], naoUsa: /ver_horarios/ },
  { nome: "salão: agenda com a Maju", antes: [...SAUDADA_NO_SALAO, "C: quero cortar com a Maju", "R: Perfeito! O horário mais próximo que tenho com ela é quinta, dia 14/01, às 14h. Ficaria bom para você?"], agora: QUARTA_A_TARDE, cadastro: "- Marina Teste (cliente_id=900)", cliente: "pode ser", usa: /fresha_agendar/, confere: marcouCom("maju", "15409518") },
  { nome: "salão: agenda finalização", antes: [...SAUDADA_NO_SALAO, "C: quero uma finalização", "R: O horário mais próximo que tenho é quinta, dia 14/01, às 14h. Ficaria bom para você?"], agora: QUARTA_A_TARDE, cadastro: "- Marina Teste (cliente_id=900)", cliente: "pode ser", naoTem: SEM_DIZER_QUEM, usa: /fresha_agendar/, confere: marcouCom(undefined, "15409748") },
  { nome: "salão: quem vai atender?", antes: [...SAUDADA_NO_SALAO, "C: quero uma hidratação", "R: Tenho quinta, dia 14/01, às 14h. Ficaria bom para você?"], agora: QUARTA_A_TARDE, cliente: "quem vai fazer?", tem: [/\bAna\b/] },
];

async function main() {
  const orgId = process.env.FRESHA_SYNC_ORG_ID;
  if (!orgId) throw new Error("FRESHA_SYNC_ORG_ID ausente — rode com --env-file=.env.local");
  const admin = createAdminClient();

  // Sem agenda ela responde de cabeça e o caso reprova por outro motivo: melhor nem gastar.
  await fetchReal("http://fresha-api:8000/").catch(() => {
    throw new Error("A agenda não responde em FRESHA_API_BASE_URL. Abra o túnel SSH para o fresha-api do servidor e rode de novo.");
  });

  const { count, error: baseErr } = await admin.from("ai_chunks").select("id", { count: "exact", head: true }).eq("organization_id", orgId);
  if (baseErr) throw new Error(`Não consegui ler a base de conhecimento: ${baseErr.message}`);
  if (!count) console.info("AVISO: a base de conhecimento está vazia — preço e política vão falhar. Rode o seed com o worker ligado e crédito na OpenAI.\n");

  const agentes = admin.from("ai_agents").select("id").eq("organization_id", orgId).eq("channel", "whatsapp").is("archived_at", null);
  const { data: agente, error: erroDoAgente } = await (DO_SALAO ? agentes.eq("name", NOME_DA_ASSISTENTE_DO_SALAO) : agentes.eq("is_default", true)).single();
  if (erroDoAgente) throw new Error(`Assistente não encontrada: ${erroDoAgente.message}`);
  const { data: versao, error } = await admin
    .from("ai_agent_versions")
    .select("id, agent_id, model, status")
    .eq("organization_id", orgId)
    .eq("agent_id", agente.id)
    .in("status", ["draft", "published"])
    .order("version_number", { ascending: false })
    .limit(1)
    .single();
  if (error) throw new Error(`Nenhuma versão da Ravena: ${error.message}`);

  const args = process.argv.slice(2);
  const modelo = args.find((a) => a.startsWith("--modelo="))?.slice("--modelo=".length) || versao.model;
  const filtro = args.find((a) => !a.startsWith("--"))?.toLowerCase();
  const vezes = Math.max(1, Number(args.find((a) => a.startsWith("--vezes="))?.slice("--vezes=".length)) || 1);
  const gravarModelo = async (model: string) => {
    const { error: e } = await admin.from("ai_agent_versions").update({ model }).eq("organization_id", orgId).eq("id", versao.id);
    if (e) throw new Error(`Não consegui gravar o modelo ${model} no rascunho: ${e.message}`);
  };
  if (modelo !== versao.model) {
    if (versao.status !== "draft") throw new Error("--modelo só vale com a Ravena em rascunho: a versão publicada não muda.");
    const { data: existe } = await admin.from("ai_models").select("model_id").eq("model_id", modelo).maybeSingle();
    if (!existe) throw new Error(`Modelo ${modelo} não está no catálogo.`);
  }
  const [parte, partes] = (args.find((a) => a.startsWith("--parte="))?.slice("--parte=".length) ?? "1/1").split("/").map(Number);
  const fila = (DO_SALAO ? CASOS_DO_SALAO : CASOS).filter((c, i) => (!filtro || filtro.split("|").some((f) => c.nome.toLowerCase().includes(f))) && i % partes! === parte! - 1).flatMap((c) => Array.from({ length: vezes }, () => c));
  const total = fila.length;
  let falhas = 0;
  let feitas = 0;
  let centavos = 0;
  const teto = Number(args.find((a) => a.startsWith("--teto="))?.slice("--teto=".length) ?? Infinity);
  if (!(teto > 0)) throw new Error("--teto precisa ser um número de centavos maior que zero.");
  const inicio = new Date().toISOString();
  /** Do banco, e não da soma das respostas: é o número que a OpenAI cobra, com as chamadas de apoio. */
  const gasto = async () => {
    const { data, error: e } = await admin.from("llm_calls").select("cost_cents").eq("organization_id", orgId).gte("created_at", inicio);
    if (e) throw new Error(`Não consegui ler o gasto, então parei: ${e.message}`);
    return (data ?? []).reduce((soma, l) => soma + Number(l.cost_cents ?? 0), 0);
  };

  const rodar = async (c: Caso) => {
    const gravacoes: Gravacao[] = [];
    const r = await clienteFicticia.run({ agendada: c.agendada, horasDaEquipe: c.horasDaEquipe, cadastro: c.cadastro ?? (c.agendada && "- Marina Teste (cliente_id=900)") }, () => testarVersaoDoAgente(admin as never, {
      orgId,
      agentId: versao.agent_id,
      versionId: versao.id,
      pedido: {
        sample_message: c.cliente,
        history: c.antes?.map((l) => ({ direction: l.startsWith("C: ") ? "inbound" : "outbound", body: l.slice(3) })),
        sample_contact: { name: "Cliente Teste" },
      } as never,
      ator: { userId: null, apiTokenId: null, requestId: randomUUID() },
      escritaFicticia: gravarDeMentira(gravacoes, c.horasDaEquipe),
      ...(c.agora ? { clock: () => new Date(c.agora!) } : {}),
    }));
    const dados = r.ok ? (r.data as { final_text?: string | null; cost_cents?: number | null; latency_ms?: number; ferramentas?: { nome: string }[] }) : null;
    const texto = dados?.final_text ?? "";
    const pedido = pedidoDeAvaliacao(DO_SALAO ? "salao" : "shirley");
    const usadas = (dados?.ferramentas ?? []).map((f) => f.nome);
    centavos += Number(dados?.cost_cents ?? 0);
    // A trava segura "vou repassar para a equipe" até a passagem ser feita, e aí o sistema entrega a frase junto.
    const avisoSaiNaPassagem = !texto && r.ok && usadas.some((f) => /handoff/.test(f));
    const erros = avisoSaiNaPassagem
      ? (c.usa?.test("request_human_handoff") ? [] : ["passou para a equipe sem precisar"])
      : !texto
      ? [r.ok ? "não respondeu" : "o simulador falhou (veja o log acima; sem crédito dá aqui)"]
      : [
          ...(c.tem ?? []).filter((x) => !x.test(texto)).map((x) => `faltou ${x}`),
          ...(c.naoTem ?? []).filter((x) => x.test(texto)).map((x) => `não podia ter ${x}`),
          ...(c.usa && !usadas.some((f) => c.usa!.test(f)) ? [`não chamou ${c.usa}`] : []),
          ...(c.confere?.(gravacoes) ?? []),
          ...(c.naoUsa ? usadas.filter((f) => c.naoUsa!.test(f)).map((f) => `não podia chamar ${f}`) : []),
          ...(prometeuSemTransferir(texto, usadas) ? ["disse que ia passar para a equipe e não transferiu"] : []),
          ...(c.pedeAvaliacao === true && !texto.trimEnd().endsWith(pedido) ? ["o pedido de avaliação não saiu igual ao aprovado"] : []),
          ...(c.pedeAvaliacao === false && /google|estrelas|g\.page/i.test(texto) ? ["não podia pedir avaliação"] : []),
          ...problemasDeEstilo(texto.replace(pedido, "")),
        ];
    if (erros.length) falhas++;
    console.info(`\n${erros.length ? "✗" : "✓"} ${c.nome}\n  Cliente: ${c.cliente.replace(/\n/g, "\n           ")}\n  Ravena:  ${(avisoSaiNaPassagem ? "(passou para a equipe; o aviso sai junto)" : texto).replace(/\n/g, "\n           ")}${erros.map((e) => `\n  >> ${e}`).join("")}\n  (${((dados?.latency_ms ?? 0) / 1000).toFixed(1)} s · ferramentas: ${usadas.join(", ") || "nenhuma"})`);
  };
  try {
    if (modelo !== versao.model) await gravarModelo(modelo);
    await Promise.all(Array.from({ length: Math.ceil(8 / partes!) }, async () => { for (;;) {
      if ((await gasto()) >= teto) return;
      const c = fila.shift();
      if (!c) return;
      await rodar(c);
      feitas++;
    } }));
  } finally {
    if (modelo !== versao.model) await gravarModelo(versao.model);
  }

  if (feitas < total) console.info(`\nPAROU NO TETO: ${total - feitas} conversas não rodaram.`);
  console.info(`\n${feitas - falhas}/${feitas} passaram · modelo ${modelo} · custo ${(await gasto()).toFixed(2)} centavos de dólar no banco (${centavos.toFixed(2)} só nas respostas)`);
  process.exit(falhas ? 2 : 0);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
