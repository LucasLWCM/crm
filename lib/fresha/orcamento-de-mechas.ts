import { curtidaPositiva, FUSO_DO_SALAO } from "./confirmacao-de-horario";
import type { NumeroDeAtendimento } from "./numero-do-salao";

/**
 * ORÇAMENTO DAS MECHAS — a régua, sem banco e sem rede.
 *
 * Quem fez o teste de mechas sai do salão esperando o orçamento, e quem sabe o valor é a equipe. Entra também
 * quem a equipe colocou à mão em "Orçamento pendente", no funil. Às 9h e às
 * 18h a rotina pergunta, uma mensagem por cliente, até a resposta chegar; mostra como a mensagem vai ficar e
 * só escreve para a cliente depois do "sim". Preço na conversa errada não se desfaz: na dúvida de quem é o
 * valor, pergunta em vez de adivinhar.
 */
const COBRANCAS_POR_VEZ = 5;
/** Áudio que não foi transcrito nesse tempo é tratado como resposta sem valor. */
const ESPERA_DA_TRANSCRICAO_MS = 10 * 60_000;
const DIAS_LIDOS_ANTES_DE_HOJE = 2;

export interface TesteDeMechas {
  cliente_id: string;
  nome: string;
  telefone: string | null;
  /** AAAA-MM-DD */
  dia: string;
  /** HH:MM; vazia no cartão do funil, que não diz quando foi o teste. */
  hora: string;
  profissional: string;
  numero: NumeroDeAtendimento;
}

export interface LinhaDoOrcamento {
  id: string;
  cliente_id: string;
  dia: string;
  status: "pendente" | "a_confirmar" | "enviando" | "enviado" | "dispensado" | "falhou";
  orcamento: string | null;
  /** A última rodada em que foi cobrada: `AAAA-MM-DD:manha` ou `:noite`. */
  rodada: string | null;
  /** Até onde as mensagens da equipe já foram lidas. */
  visto_ate: string | null;
  /** As mensagens que a rotina mandou sobre esta cliente: é por elas que a resposta citada acha a linha. */
  perguntas: string[];
}

export interface MensagemDaEquipe {
  id: string;
  /** Escrito, ou o áudio transcrito. */
  texto: string | null;
  em: string;
  /** O id, no CRM, da mensagem em cima da qual ela respondeu. */
  citada: string | null;
  curtida: boolean;
  transcrevendo: boolean;
}

export interface PortasDoOrcamento {
  agora(): Date;
  canalPronto(numero: NumeroDeAtendimento): Promise<boolean>;
  /** Testes de mechas já terminados desde o dia dado, sem faltas nem cancelamentos. */
  testes(desde: string): Promise<TesteDeMechas[]>;
  /** Quem a equipe colocou à mão em "Orçamento pendente" e continua lá; `dia` é o de quando entrou. */
  cartoes(): Promise<TesteDeMechas[]>;
  jaColheu(rodada: string): boolean;
  colheu(rodada: string): void;
  abertas(): Promise<LinhaDoOrcamento[]>;
  criar(novas: { dia: string; cliente_id: string }[]): Promise<void>;
  gravar(linha: LinhaDoOrcamento, campos: Partial<LinhaDoOrcamento> & { motivo?: string }): Promise<void>;
  /** As mensagens da equipe depois desse instante, da mais antiga para a mais nova. */
  mensagens(depoisDe: string): Promise<MensagemDaEquipe[]>;
  /** Um aviso saiu entre essa mensagem nossa e esse instante. */
  avisoDepoisDe(mensagemId: string | undefined, ate: string): Promise<boolean>;
  /** Sempre o mesmo id para a mesma chave: repetir o envio não duplica a mensagem. */
  idPara(linha: { id: string }, chave: string): string;
  falarComEquipe(id: string, texto: string): Promise<boolean>;
  falarComCliente(linha: LinhaDoOrcamento, teste: TesteDeMechas, texto: string): Promise<{ ok: true } | { ok: false; motivo: string }>;
  avisarCentral(titulo: string, corpo: string): Promise<void>;
}

export interface ResultadoDosOrcamentos {
  cobrancas: number;
  enviados: number;
  falhas: number;
}

const semAcento = (t: string) => t.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
const VALOR = /\d|\b(mil|cem|cento|reais|\w+centos)\b/;
const PALAVRAS_DE_SIM = new Set(
  "sim s isso confirmo confirma confirmado pode mandar manda enviar envia ok okay certo ta esta perfeito mesmo por favor claro beleza e ser".split(" "),
);

export function interpretar(bruto: string): "valor" | "sim" | "nao" | "dispensa" | "outro" {
  const texto = semAcento(bruto);
  if (VALOR.test(texto)) return "valor";
  if (/\bnao (precisa|tem orcamento|veio|fez|vai fazer)\b|\bsem orcamento\b/.test(texto)) return "dispensa";
  const palavras = texto.match(/[a-z]+/g) ?? [];
  if (palavras[0] === "nao") return "nao";
  if (palavras.length === 0) return [...bruto.matchAll(/\p{Extended_Pictographic}/gu)].some((e) => curtidaPositiva(e[0])) ? "sim" : "outro";
  return palavras.every((p) => PALAVRAS_DE_SIM.has(p)) ? "sim" : "outro";
}

const PROCEDIMENTOS: [RegExp, string][] = [
  [/^mechas$/i, "Mechas"],
  [/^(altera[çc][ãa]o\s+(d[eo]\s+)?)?fundo$/i, "Alteração de fundo"],
  [/^corte(\s+com\s+finaliza[çc][ãa]o)?$/i, "Corte com finalização"],
];
/** O modelo da mensagem já fala do brinde. */
const LINHA_DO_BRINDE = /^\W*(lembrando|voc[êe] ganha|ganha|\d*\s*tratamentos?)\b.*brinde.*$/gim;
const ENTRE_PROCEDIMENTOS = /[\n;+]|,(?!\d)|\s+(?:e|mais)\s+|(?<=\d)\s+(?!reais)(?=\p{L})/iu;
const PROCEDIMENTO_E_VALOR = /^(\p{L}[\p{L}\s]{3,40}?)?\s*[:=-]?\s*(?:r\$\s*)?(\d+(?:[.,]\d+)*)(?:\s*reais)?[.!]?$/iu;

const emReais = (valor: string) => valor.replace(/^\d+(?=(,\d+)?$)/, (inteiro) => Number(inteiro).toLocaleString("pt-BR"));

/** Uma linha por procedimento citado. O que não couber nesse formato vai como foi escrito. */
export function formatarOrcamento(texto: string): string {
  const limpo = texto.replace(LINHA_DO_BRINDE, "").trim().replace(/^n[ãa]o\s*[,.:;]?\s+(é\s+)?/i, "");
  const nomes = new Set<string>();
  const linhas: string[] = [];
  for (const parte of limpo.split(ENTRE_PROCEDIMENTOS).map((x) => x.trim()).filter(Boolean)) {
    const [, citado, valor] = PROCEDIMENTO_E_VALOR.exec(parte) ?? [null, parte, null];
    // Valor sem procedimento é o das mechas: é delas o teste.
    const bruto = (citado ?? "mechas").trim();
    const conhecido = PROCEDIMENTOS.find(([r]) => r.test(bruto))?.[1];
    const nome = conhecido ?? bruto.charAt(0).toUpperCase() + bruto.slice(1);
    if ((!valor && !conhecido) || nomes.has(nome)) return limpo;
    nomes.add(nome);
    linhas.push(valor ? `${nome} R$ ${emReais(valor)}` : nome);
  }
  return linhas.join("\n");
}

/** DDD e os oito últimos dígitos: o nono dígito aparece em um cadastro e falta no outro. */
const telefoneCurto = (telefone: string | null) => {
  const d = (telefone ?? "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  return d.length < 10 ? null : d.slice(0, 2) + d.slice(-8);
};

const noSalao = (d: Date) => d.toLocaleString("sv-SE", { timeZone: FUSO_DO_SALAO });
const diaMes = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
const primeiroNome = (nome: string) => nome.trim().split(/\s+/)[0] ?? "";
const chaveDe = (x: { dia: string; cliente_id: string }) => `${x.dia}|${x.cliente_id}`;

function rodadaDe(agora: Date): string | null {
  const local = noSalao(agora);
  const hora = Number(local.slice(11, 13));
  if (hora >= 9 && hora < 12) return `${local.slice(0, 10)}:manha`;
  return hora >= 18 && hora < 21 ? `${local.slice(0, 10)}:noite` : null;
}

const horaDeFalarComCliente = (agora: Date) => {
  const hora = Number(noSalao(agora).slice(11, 13));
  return hora >= 8 && hora < 21;
};

export function textoDoPedido(t: TesteDeMechas, hoje: string, deNovo: boolean): string {
  const hora = t.hora.replace(/^0/, "").replace(":00", "h").replace(":", "h");
  const qual = t.hora
    ? `Qual é o orçamento das mechas de *${t.nome}*? O teste foi ${t.dia === hoje ? "hoje" : `dia ${diaMes(t.dia)}`} às ${hora}, com a ${t.profissional}.`
    : `Qual é o orçamento de *${t.nome}*? Ela está em *Orçamento pendente* no funil do CRM.`;
  return [
    `${deNovo ? "Ainda falta este orçamento" : "Oi! Tenho um orçamento para passar"} 🤎`,
    qual,
    "Responda *em cima desta mensagem* com os procedimentos e valores. Exemplo: _Mechas 900, fundo 150, corte 250_. Se não tiver orçamento, responda *não precisa*.",
  ].join("\n\n");
}

/** O texto que o salão já usava, com os procedimentos que a equipe citou. */
export function textoDaCliente(t: TesteDeMechas, orcamento: string): string {
  const nome = primeiroNome(t.nome);
  return [
    `Oi${nome ? `, ${nome}` : ""}! Aqui é a Ravena, do Atemporal Salon 🤎`,
    "Como solicitado, irei encaminhar o orçamento referente aos procedimentos para a sua transformação.",
    orcamento,
    "Lembrando que você ganha 2 tratamentos de brinde 🎁 feitos no mesmo dia.",
    "Qual data você tem interesse em agendar?",
  ].join("\n\n");
}

const textoDaPrevia = (t: TesteDeMechas, orcamento: string) =>
  [
    `Vou mandar esta mensagem para *${t.nome}*:`,
    textoDaCliente(t, orcamento).replace(/^(?=.)/gm, "> "),
    "Posso enviar? Responda *sim*, ou mande o valor certo *em cima desta mensagem*.",
  ].join("\n\n");

const QUAL_CLIENTE = "Tem mais de uma cliente esperando. De quem é? Responda *em cima da mensagem* dela, por gentileza, para eu não trocar 🤎";
const FALTOU_VALOR = "Não achei o valor nessa resposta. Me responda *em cima da mensagem* da cliente com o valor, ou com *não precisa* se não tiver orçamento.";
const PREVIA_ANTIGA = "Essa mensagem já mudou. Responda *sim* em cima da última que mandei sobre ela, por gentileza.";

export async function rodarOrcamentos(p: PortasDoOrcamento): Promise<ResultadoDosOrcamentos> {
  const feito: ResultadoDosOrcamentos = { cobrancas: 0, enviados: 0, falhas: 0 };
  const agora = p.agora();
  const hoje = noSalao(agora).slice(0, 10);
  const rodada = rodadaDe(agora);
  // Sem o WhatsApp que fala com a equipe não há pergunta nem resposta: tudo espera.
  if (!(await p.canalPronto("shirley"))) return feito;

  if (rodada && !p.jaColheu(rodada)) {
    const desde = new Date(Date.parse(`${hoje}T12:00:00Z`) - DIAS_LIDOS_ANTES_DE_HOJE * 86_400_000).toISOString().slice(0, 10);
    // Pedido antigo ainda aberto também conta: a mesma cliente na agenda e no funil é um orçamento só.
    const maisAntigo = (await p.abertas()).reduce((menor, l) => (l.dia < menor ? l.dia : menor), desde);
    const [naAgenda, noFunil] = [await p.testes(maisAntigo), await p.cartoes()];
    const daAgenda = new Set(naAgenda.map((t) => telefoneCurto(t.telefone)).filter(Boolean));
    const vistos = [
      ...naAgenda.filter((t) => t.dia >= desde),
      ...noFunil.filter((t) => !daAgenda.has(telefoneCurto(t.telefone))),
    ];
    if (vistos.length > 0) await p.criar(vistos.map(({ dia, cliente_id }) => ({ dia, cliente_id })));
    p.colheu(rodada);
  }

  const linhas = await p.abertas();
  if (linhas.length === 0) return feito;

  let agenda: Promise<Map<string, TesteDeMechas>> | null = null;
  const testeDe = async (l: LinhaDoOrcamento) => {
    const primeiroDia = linhas.reduce((menor, x) => (x.dia < menor ? x.dia : menor), hoje);
    agenda ??= Promise.all([p.testes(primeiroDia), p.cartoes()]).then((ts) => new Map(ts.flat().map((t) => [chaveDe(t), t])));
    return (await agenda).get(chaveDe(l)) ?? null;
  };
  const perguntar = async (l: LinhaDoOrcamento, chave: string, texto: string, campos: Partial<LinhaDoOrcamento> = {}) => {
    const id = p.idPara(l, chave);
    // Grava antes de enviar: resposta em cima de mensagem que a linha não conhece ficaria sem dona.
    await p.gravar(l, { ...campos, perguntas: [...l.perguntas.filter((x) => x !== id), id] });
    if (await p.falarComEquipe(id, texto)) return true;
    feito.falhas++;
    return false;
  };

  let lidoAte = linhas.map((l) => l.visto_ate).filter((v): v is string => v !== null).sort().at(-1) ?? null;

  const tratar = async (msg: MensagemDaEquipe) => {
    const explicar = (texto: string) => p.falarComEquipe(p.idPara(msg, "explica"), texto);
    const emAberto = linhas.filter((l) => l.status === "pendente" || l.status === "a_confirmar");
    const tipo = msg.curtida ? "sim" : interpretar(msg.texto ?? "");
    let alvo = msg.citada ? emAberto.find((l) => l.perguntas.includes(msg.citada!)) : undefined;
    // Em cima de outra conversa, ou de uma já resolvida: não é com a rotina.
    if (msg.citada && !alvo) return;
    if (msg.curtida && alvo?.status !== "a_confirmar") return;
    if (!alvo) {
      if (tipo === "outro") return;
      const possiveis = tipo === "sim" || tipo === "nao" ? emAberto.filter((l) => l.status === "a_confirmar") : emAberto;
      if (possiveis.length > 1) return void (await explicar(QUAL_CLIENTE));
      alvo = possiveis[0];
      if (!alvo) return;
      // "Ok" para o aviso de uma cliente não pode mandar o orçamento de outra.
      if (tipo === "sim" && (await p.avisoDepoisDe(alvo.perguntas.at(-1), msg.em))) {
        return void (await explicar("Mandei um aviso depois desse orçamento, e não quero confundir. Responda *sim em cima da mensagem* do orçamento para eu enviar, por gentileza 🤎"));
      }
    }

    if (tipo === "dispensa") {
      await p.gravar(alvo, { status: "dispensado", motivo: "equipe_dispensou" });
      return void (await explicar("Certo, não pergunto mais desse orçamento 🤎"));
    }
    if (tipo === "valor") {
      const teste = await testeDe(alvo);
      if (!teste) return void (await p.gravar(alvo, { status: "dispensado", motivo: "saiu_da_agenda" }));
      const orcamento = formatarOrcamento(msg.texto!);
      return void (await perguntar(alvo, `previa:${msg.id}`, textoDaPrevia(teste, orcamento), { status: "a_confirmar", orcamento }));
    }
    if (alvo.status === "a_confirmar" && tipo === "sim") {
      if (msg.citada && msg.citada !== alvo.perguntas.at(-1)) return void (await explicar(PREVIA_ANTIGA));
      await p.gravar(alvo, { status: "enviando" });
      if (!horaDeFalarComCliente(p.agora())) await explicar("Combinado! Mando às 8h, para não chegar de noite para ela 🤎");
      return;
    }
    if (alvo.status === "a_confirmar" && tipo === "nao") {
      const teste = await testeDe(alvo);
      await perguntar(alvo, `de-novo:${msg.id}`, `Não mandei nada. Qual é o valor certo para *${teste?.nome ?? "ela"}*? Responda *em cima desta mensagem*.`, {
        status: "pendente",
        orcamento: null,
      });
      return;
    }
    await explicar(FALTOU_VALOR);
  };

  if (lidoAte) {
    const inicio = lidoAte;
    for (const msg of await p.mensagens(lidoAte)) {
      if (msg.transcrevendo && agora.getTime() - Date.parse(msg.em) < ESPERA_DA_TRANSCRICAO_MS) break;
      await tratar(msg);
      lidoAte = msg.em;
    }
    if (lidoAte !== inicio) for (const l of linhas) await p.gravar(l, { visto_ate: lidoAte });
  }

  for (const l of linhas.filter((x) => x.status === "enviando")) {
    if (!horaDeFalarComCliente(agora)) break;
    const teste = await testeDe(l);
    if (teste && !(await p.canalPronto(teste.numero))) continue;
    const r = !teste
      ? ({ ok: false, motivo: "saiu_da_agenda" } as const)
      : teste.telefone
        ? await p.falarComCliente(l, teste, textoDaCliente(teste, l.orcamento!))
        : ({ ok: false, motivo: "sem_telefone" } as const);
    const quem = teste?.nome ?? "essa cliente";
    if (r.ok) {
      await p.gravar(l, { status: "enviado" });
      feito.enviados++;
      await p.falarComEquipe(p.idPara(l, "enviado"), `Pronto! Mandei o orçamento para *${quem}* 🤎`);
      continue;
    }
    await p.gravar(l, { status: "falhou", motivo: r.motivo });
    feito.falhas++;
    const porque = r.motivo === "sem_telefone" ? ", porque está sem telefone na agenda" : "";
    await p.falarComEquipe(p.idPara(l, "falhou"), `Não consegui mandar o orçamento para *${quem}*${porque}. Mande por aí, por gentileza.`);
    await p.avisarCentral("Orçamento de mechas não saiu", `O orçamento de ${quem} foi confirmado e a mensagem não saiu. Mande manualmente.`);
  }

  if (!rodada) return feito;
  const aCobrar = linhas.filter((l) => (l.status === "pendente" || l.status === "a_confirmar") && l.rodada !== rodada);
  for (const l of aCobrar.slice(0, COBRANCAS_POR_VEZ)) {
    const teste = await testeDe(l);
    if (!teste) {
      await p.gravar(l, { status: "dispensado", motivo: "saiu_da_agenda" });
      continue;
    }
    lidoAte ??= agora.toISOString();
    const texto = l.status === "a_confirmar" ? textoDaPrevia(teste, l.orcamento!) : textoDoPedido(teste, hoje, l.rodada !== null);
    if (await perguntar(l, `cobranca:${rodada}`, texto, { rodada, visto_ate: l.visto_ate ?? lidoAte })) feito.cobrancas++;
  }
  return feito;
}
