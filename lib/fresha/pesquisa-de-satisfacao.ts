import { createHash } from "node:crypto";

import { FUSO_DO_SALAO } from "./confirmacao-de-horario";
import type { NumeroDeAtendimento } from "./numero-do-salao";

/**
 * PESQUISA DE SATISFAÇÃO — a régua, sem banco e sem rede.
 *
 * A partir do meio-dia, pergunta a quem foi atendida ontem o que achou. Uma mensagem por vez em cada
 * WhatsApp, com intervalos sorteados pelo resto da tarde: disparo em massa derruba o número.
 *
 * Só elogio recebe o link do Google, depois de um agradecimento escrito sobre o que ela contou. Qualquer
 * ressalva, dúvida ou falha de leitura vai para a equipe sem link. Mandar o link só a quem elogiou é decisão do salão, que conhece a política do Google.
 */
const MINUTO = 60_000;
const HORA = 60 * MINUTO;
/** Minutos do dia, no fuso do salão. */
const ENVIO = { de: 12 * 60, alvo: 19 * 60 + 30, ate: 20 * 60 };
const RESPOSTA = { de: 8 * 60, ate: 20 * 60 + 45 };
const INTERVALO = { minimo: 5 * MINUTO, maximo: 35 * MINUTO };
/** Tempo para ela terminar de escrever em várias mensagens. */
const TERMINOU_DE_ESCREVER = 75_000;
const ESPERA_DO_AUDIO = 10 * MINUTO;
const ESPERA_DEPOIS_DO_OI = 10 * MINUTO;
const ESPERA_DA_IA = 15 * MINUTO;
/** Quanto tempo a conversa fica com a pesquisa, e não com a assistente. */
export const VALIDADE_DA_PESQUISA_MS = 48 * HORA;

const LINKS: Record<NumeroDeAtendimento, string> = {
  shirley: "https://g.page/r/CVNFa5Pu-tq8EBM/review",
  salao: "https://g.page/r/CQy-CYHlpA9L/review",
};

export interface Atendida {
  cliente_id: string;
  nome: string;
  telefone: string | null;
  contact_id: string | null;
  numero: NumeroDeAtendimento;
  profissionais: string[];
}

export type StatusDaPesquisa =
  | "a_enviar" | "enviada" | "elogiou" | "equipe" | "outro_assunto" | "sem_resposta" | "pulada" | "falhou";

export interface LinhaDaPesquisa {
  id: string;
  dia: string;
  cliente_id: string;
  numero: NumeroDeAtendimento;
  /** Guardados para o agradecimento: a agenda só é lida de novo no envio. */
  nome: string;
  profissionais: string[];
  status: StatusDaPesquisa;
  motivo: string | null;
  enviada_em: string | null;
  /** Até que mensagem dela já foi lida; `motivo` diz por que ainda não houve resposta. */
  visto_ate: string | null;
  google_em?: string | null;
}

export const CLASSES = ["so_elogio", "ressalva", "duvida", "outro_assunto", "so_cumprimento"] as const;
export const MOTIVOS = ["cor", "corte", "atendimento", "demora", "preco", "outro"] as const;
export interface Leitura {
  classe: (typeof CLASSES)[number];
  /** Além da opinião, ela pergunta ou pede alguma coisa. */
  pede_algo: boolean;
  motivo: (typeof MOTIVOS)[number];
  resumo: string;
}

/** O agradecimento escrito para esta cliente, por uma segunda leitura independente da primeira. */
export interface Escrita {
  /** A segunda leitura achou uma crítica que a primeira deixou passar. */
  tem_ressalva: boolean;
  acolhimento: string;
}

export interface FalaDaCliente {
  texto: string | null;
  em: string;
  transcrevendo: boolean;
}

/** `adiar` = agora não (conversa em andamento); `pular` = esta cliente não recebe. */
export type Situacao = "pode" | "adiar" | { pular: string };

export interface PortasDaPesquisa {
  agora(): Date;
  canalPronto(numero: NumeroDeAtendimento): Promise<boolean>;
  /** Quem compareceu nesse dia, uma por telefone. */
  atendidas(dia: string): Promise<Atendida[]>;
  jaPlanejou(dia: string): boolean;
  planejou(dia: string): void;
  /** As que faltam enviar e as que esperam resposta. */
  linhas(): Promise<LinhaDaPesquisa[]>;
  criar(novas: Pick<LinhaDaPesquisa, "dia" | "cliente_id" | "numero" | "nome" | "profissionais">[]): Promise<void>;
  /** Lança quando outra rodada mudou a linha. */
  gravar(linha: LinhaDaPesquisa, campos: Partial<LinhaDaPesquisa>): Promise<void>;
  ultimoEnvio(numero: NumeroDeAtendimento): Promise<Date | null>;
  situacao(cliente: Atendida): Promise<Situacao>;
  /** `chave` identifica a mensagem: a mesma nunca sai duas vezes. */
  enviar(
    linha: LinhaDaPesquisa,
    chave: "abertura" | "resposta" | "convite",
    texto: string,
    cliente?: Atendida,
  ): Promise<{ ok: true } | { ok: false; motivo: string }>;
  /** A assistente não responde nesta conversa até a pesquisa acabar. */
  silenciar(linha: LinhaDaPesquisa, ate: Date): Promise<void>;
  respostas(linha: LinhaDaPesquisa): Promise<{
    falas: FalaDaCliente[];
    equipeEm: Date | null;
    /** Lembrete ou oferta de vaga saiu depois da pesquisa: o que ela disser agora é sobre isso. */
    outroAviso: boolean;
  }>;
  /** `null` = a IA não respondeu. */
  ler(linha: LinhaDaPesquisa, textos: string[]): Promise<Leitura | null>;
  /** `null` = a IA não respondeu. */
  escrever(linha: LinhaDaPesquisa, textos: string[]): Promise<Escrita | null>;
  jaPediuGoogle(linha: LinhaDaPesquisa): Promise<boolean>;
  /** `calada`: volta à assistente; `respondendo`: e ela responde o que ficou pendente; `equipe`: segue a pausa de quem falou. */
  soltar(linha: LinhaDaPesquisa, como: "calada" | "respondendo" | "equipe"): Promise<void>;
  /** `porque` é o que a equipe lê dentro da conversa. */
  passarParaEquipe(linha: LinhaDaPesquisa, titulo: string, corpo: string, porque: string): Promise<void>;
}

export interface ResultadoDaPesquisa {
  enviadas: number;
  elogios: number;
  para_equipe: number;
  falhas: number;
}

const sorteio = (chave: string, teto: number) => createHash("sha256").update(chave).digest().readUInt32BE(0) % teto;

function noSalao(instante: Date): { dia: string; minutos: number } {
  const t = instante.toLocaleString("sv-SE", { timeZone: FUSO_DO_SALAO });
  return { dia: t.slice(0, 10), minutos: Number(t.slice(11, 13)) * 60 + Number(t.slice(14, 16)) };
}

const vespera = (dia: string) => new Date(Date.parse(`${dia}T12:00:00Z`) - 24 * HORA).toISOString().slice(0, 10);

function primeiroNome(nome: string): string {
  const p = nome.trim().split(/\s+/)[0] ?? "";
  return p && p.charAt(0).toLocaleUpperCase("pt-BR") + p.slice(1).toLocaleLowerCase("pt-BR");
}

const comNome = (nome: string) => (primeiroNome(nome) ? `, ${primeiroNome(nome)}` : "");

export const textoDeAbertura = (nome: string) =>
  [
    `Oi${comNome(nome)}! Aqui é a Ravena, do Atemporal Salon 🤎`,
    "Foi um prazer ter você aqui com a gente ontem!",
    "Queria muito saber: o que você achou do seu cabelo e do atendimento? Pode ser bem sincera. " +
      "Se gostou, vou adorar saber, e se algo não ficou como você esperava, me conta também, para a gente poder cuidar disso 🌷",
  ].join("\n\n");

/** Texto de IA que não pode chegar à cliente: link, número (preço, hora, nota) ou tamanho de textão. */
const serve = (t: string) => t.length > 0 && t.length <= 400 && !/\d|https?:|www\.|\.com|g\.page/i.test(t);

/**
 * Texto do Lucas, igual para todas, na pesquisa e na conversa com a Ravena. O pessoal vem na mensagem
 * anterior. As 5 estrelas são ditas com todas as letras: sem isso, há quem dê 3 achando que é nota boa.
 */
export const pedidoDeAvaliacao = (numero: NumeroDeAtendimento) =>
  [
    "Posso te pedir uma coisinha? Você pode contar lá no Google essa experiência que teve com a gente?",
    "Se puder deixar as suas *5 estrelas* ⭐⭐⭐⭐⭐ e *escrever o que achou*, vai ajudar muito outras pessoas que ainda estão em dúvida " +
      `sobre cortar o cabelo ${numero === "shirley" ? "com a Shirley" : "aqui no salão"} 🤎`,
    LINKS[numero],
  ].join("\n\n");

/** Uma ou duas mensagens: o agradecimento e, depois, o pedido de avaliação com o link no fim. */
export function textosDoElogio(
  nome: string,
  numero: NumeroDeAtendimento,
  profissionais: string[],
  pedeAvaliacao: boolean,
  escrita: Escrita | null,
): string[] {
  const quem = profissionais.length > 0 ? profissionais.map((p) => `a ${p}`).join(" e ") : "a equipe";
  const acolhimento = escrita?.acolhimento.trim() ?? "";
  return [
    // Pergunta aqui pediria uma resposta que a pesquisa não vai ler.
    serve(acolhimento) && !acolhimento.includes("?")
      ? acolhimento
      : `Que alegria ler isso${comNome(nome)}! 🥹🤎 Já vou contar para ${quem}. Muito obrigada pelo carinho!`,
    ...(pedeAvaliacao ? [pedidoDeAvaliacao(numero)] : []),
  ];
}

const textoDaRessalva = (nome: string) =>
  `Obrigada por me contar${comNome(nome)}. Sua opinião é muito importante para a gente 🤎\n\n` +
  "Vou passar agora para a nossa equipe ver isso com cuidado e falar com você por aqui.";

/** Palavras que quase nunca aparecem num elogio puro. A IA pode errar para o lado do link; isto não deixa. */
const DENUNCIA_RESSALVA =
  /\b((uma|que) pena|infelizmente|exceto|tirando|unica coisa|demor\w*|atras(o|ou|ada|ado|aram)|caro|salgado|nao gostei|nao curti|nao ficou|decepcion\w*|reclam\w*|(nota|dou)( um)? [0-9]([.,]\d+)?(?!\d))\b/;
/** Podem abrir uma crítica ou um elogio ("estava com medo, mas amei"): só passam com a segunda leitura. */
const PODE_SER_RESSALVA = /\b(mas|porem|so que|entretanto|contudo|no entanto|apesar)\b/;
/** O elogio que usa a palavra da reclamação. */
const NADA_A_RECLAMAR = /\b(nao (tenho|tem|ha)|nada|sem)( nada)?( a| do que| de que| o que| que| pra| para)? reclamar\b/g;

export function destinoDaResposta(l: Leitura, textos: string[]): "link" | "conferir" | "equipe" | "outro" | "cumprimento" {
  if (l.classe === "outro_assunto") return "outro";
  if (l.classe === "so_cumprimento") return "cumprimento";
  const texto = textos.join(" ").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(NADA_A_RECLAMAR, "");
  if (l.classe !== "so_elogio" || DENUNCIA_RESSALVA.test(texto)) return "equipe";
  return PODE_SER_RESSALVA.test(texto) ? "conferir" : "link";
}

const NOME_DO_MOTIVO: Record<Leitura["motivo"], string> = {
  cor: "cor", corte: "corte", atendimento: "atendimento", demora: "demora", preco: "preço", outro: "outro",
};
const SEM_LEITURA: Leitura = {
  classe: "duvida", pede_algo: false, motivo: "outro", resumo: "Não consegui interpretar a resposta. Leia a conversa.",
};

/** Quando a próxima pode sair: o que falta dividido pela tarde, com folga sorteada para nunca ser regular. */
function liberadaEm(ultimo: Date | null, faltam: number, agora: Date, numero: NumeroDeAtendimento): number {
  const { dia, minutos } = noSalao(agora);
  const instante = (minuto: number) => agora.getTime() - (agora.getTime() % MINUTO) + (minuto - minutos) * MINUTO;
  if (!ultimo || noSalao(ultimo).dia !== dia) return instante(ENVIO.de) + sorteio(`${dia}:${numero}`, 12 * MINUTO);
  const medio = Math.min(INTERVALO.maximo, Math.max(INTERVALO.minimo, (instante(ENVIO.alvo) - ultimo.getTime()) / faltam));
  return ultimo.getTime() + medio * (0.6 + sorteio(`${ultimo.getTime()}`, 800) / 1000);
}

export async function rodarPesquisa(p: PortasDaPesquisa): Promise<ResultadoDaPesquisa> {
  const feito: ResultadoDaPesquisa = { enviadas: 0, elogios: 0, para_equipe: 0, falhas: 0 };
  let erro: unknown;
  for (const l of (await p.linhas()).filter((x) => x.status === "enviada")) {
    try {
      await cuidarDaResposta(p, l, feito);
    } catch (err) {
      erro ??= err;
    }
  }
  await enviarProximas(p, feito);
  if (erro) throw erro;
  return feito;
}

async function enviarProximas(p: PortasDaPesquisa, feito: ResultadoDaPesquisa): Promise<void> {
  const { dia: hoje, minutos } = noSalao(p.agora());
  const ontem = vespera(hoje);
  const noHorario = minutos >= ENVIO.de && minutos < ENVIO.ate;

  if (noHorario && !p.jaPlanejou(hoje)) {
    const novas = (await p.atendidas(ontem)).map(({ cliente_id, numero, nome, profissionais }) => ({
      dia: ontem, cliente_id, numero, nome: primeiroNome(nome), profissionais,
    }));
    if (novas.length > 0) await p.criar(novas);
    p.planejou(hoje);
  }

  const fila: LinhaDaPesquisa[] = [];
  for (const l of (await p.linhas()).filter((x) => x.status === "a_enviar")) {
    if (l.dia === ontem && minutos < ENVIO.ate) fila.push(l);
    else await p.gravar(l, { status: "pulada", motivo: "nao_deu_tempo" });
  }
  if (!noHorario || fila.length === 0) return;

  let agenda: Map<string, Atendida> | null = null;
  for (const numero of ["shirley", "salao"] as const) {
    const dela = fila.filter((l) => l.numero === numero).sort((a, b) => sorteio(a.id, 1e6) - sorteio(b.id, 1e6));
    if (dela.length === 0) continue;
    if (p.agora().getTime() < liberadaEm(await p.ultimoEnvio(numero), dela.length, p.agora(), numero)) continue;
    if (!(await p.canalPronto(numero))) continue;
    // Lida na hora: o telefone não fica guardado, e a falta pode ter sido marcada depois do meio-dia.
    agenda ??= new Map((await p.atendidas(ontem)).map((c) => [c.cliente_id, c]));

    for (const l of dela) {
      const cliente = agenda.get(l.cliente_id);
      const situacao: Situacao = cliente ? await p.situacao(cliente) : { pular: "saiu_da_agenda" };
      if (situacao === "adiar") continue;
      if (situacao !== "pode") {
        await p.gravar(l, { status: "pulada", motivo: situacao.pular });
        continue;
      }
      // O carimbo vem antes do envio: rodada repetida não manda em dobro.
      const agora = p.agora();
      await p.gravar(l, { status: "enviada", enviada_em: agora.toISOString() });
      const r = await p.enviar(l, "abertura", textoDeAbertura(l.nome), cliente);
      if (r.ok) {
        await p.silenciar(l, new Date(agora.getTime() + VALIDADE_DA_PESQUISA_MS));
        feito.enviadas++;
      } else {
        await p.gravar(l, { status: "falhou", motivo: r.motivo });
        feito.falhas++;
      }
      break;
    }
  }
}

async function cuidarDaResposta(p: PortasDaPesquisa, l: LinhaDaPesquisa, feito: ResultadoDaPesquisa): Promise<void> {
  const agora = p.agora().getTime();
  const { falas, equipeEm, outroAviso } = await p.respostas(l);
  if (equipeEm) {
    await p.gravar(l, { status: "equipe", motivo: "equipe_falou" });
    await p.soltar(l, "equipe");
    return;
  }
  const entregarARavena = async () => {
    await p.gravar(l, { status: "outro_assunto", motivo: null });
    await p.soltar(l, "respondendo");
  };
  if (outroAviso) return entregarARavena();
  const ultima = falas.at(-1);
  if (!ultima) {
    if (agora - Date.parse(l.enviada_em!) >= VALIDADE_DA_PESQUISA_MS) await p.gravar(l, { status: "sem_resposta" });
    return;
  }
  const idade = agora - Date.parse(ultima.em);
  if (idade < TERMINOU_DE_ESCREVER) return;
  if (falas.some((f) => f.transcrevendo) && idade < ESPERA_DO_AUDIO) return;

  const { minutos } = noSalao(p.agora());
  const deDia = minutos >= RESPOSTA.de && minutos < RESPOSTA.ate;

  if (l.visto_ate && Date.parse(l.visto_ate) >= Date.parse(ultima.em)) {
    if (l.motivo === "cumprimento") return idade < ESPERA_DEPOIS_DO_OI ? undefined : entregarARavena();
    if (l.motivo === "noite" && !deDia) return;
  }

  const textos = falas.map((f) => f.texto?.trim() || "[áudio, foto ou vídeo sem texto]");
  const lida = await p.ler(l, textos);
  if (!lida && idade < ESPERA_DA_IA) return;
  const leitura = lida ?? SEM_LEITURA;
  const destino = destinoDaResposta(leitura, textos);

  if (destino === "outro") return entregarARavena();
  if (destino === "cumprimento") return p.gravar(l, { visto_ate: ultima.em, motivo: "cumprimento" });
  if (!deDia) return p.gravar(l, { visto_ate: ultima.em, motivo: "noite" });

  const escrita = destino === "equipe" ? null : await p.escrever(l, textos);
  if (destino === "conferir" && !escrita && idade < ESPERA_DA_IA) return;

  if (escrita ? !escrita.tem_ressalva : destino === "link") {
    const pede = !(await p.jaPediuGoogle(l));
    await p.gravar(l, { status: "elogiou", motivo: null, ...(pede ? { google_em: p.agora().toISOString() } : {}) });
    // A pergunta dela volta à fila ANTES do agradecimento: depois dele, deixaria de ser a última fala.
    if (leitura.pede_algo) await p.soltar(l, "respondendo");
    const [agradecimento, convite] = textosDoElogio(l.nome, l.numero, l.profissionais, pede, escrita);
    let r = await p.enviar(l, "resposta", agradecimento!);
    if (r.ok && convite) r = await p.enviar(l, "convite", convite);
    if (!leitura.pede_algo) await p.soltar(l, "calada");
    if (r.ok) feito.elogios++;
    else feito.falhas++;
    return;
  }

  await p.gravar(l, { status: "equipe", motivo: leitura.motivo });
  await p.passarParaEquipe(
    l,
    `Pesquisa de satisfação: ${l.nome || "cliente"} precisa de atenção (${NOME_DO_MOTIVO[leitura.motivo]})`,
    `${leitura.resumo}\n\nAtendida por ${l.profissionais.join(" e ") || "profissional não identificada"} em ${l.dia.slice(8, 10)}/${l.dia.slice(5, 7)}. O link do Google não foi enviado.`,
    leitura.resumo,
  );
  const r = await p.enviar(l, "resposta", textoDaRessalva(l.nome));
  feito.para_equipe++;
  if (!r.ok) feito.falhas++;
}
