import { createHash } from "node:crypto";

import type { NumeroDeAtendimento } from "./numero-do-salao";

/**
 * CONFIRMAÇÃO DE HORÁRIO — a régua, sem banco e sem rede.
 *
 *   dois dias antes, 17h      → lembrete a quem ainda não está confirmada na agenda da Fresha;
 *   véspera, a partir das 8h  → aviso de cancelamento a quem ficou em silêncio;
 *   véspera, ao meio-dia      → cancela e avisa a cliente e a equipe.
 *
 * Exceção (`diaNaVespera`, da chave LEMBRETE_NA_VESPERA): o dia que perdeu o prazo normal recebe um
 * lembrete só, na véspera, e quem não responder até as 8h do próprio dia tem o horário cancelado.
 *
 * A rotina só age sobre SILÊNCIO comprovado. Quem confirmou não recebe mais nada, e qualquer dúvida
 * (respondeu sem confirmar, a equipe assumiu, o aviso não chegou, o WhatsApp caiu) vai para a equipe:
 * cancelar o horário de quem respondeu é pior do que deixar um horário sem confirmação.
 *
 * Cada WhatsApp roda a sua: o da Shirley fala com quem tem horário com ela, e o do salão, com quem só tem
 * com a Maju ou a Ana. Uma cliente recebe um lembrete por dia, que cita todos os horários dela.
 *
 * Quem marca como confirmada é a Ravena, pela agenda, ou a equipe, na própria Fresha. A agenda é relida
 * imediatamente antes de cada mensagem e de cada cancelamento.
 */
export const FUSO_DO_SALAO = "America/Campo_Grande";
/** Com eles a gerência acha, na Central, o que pede uma pessoa. */
export const TITULO_DE_CONFIRMAR = "Confirmar o horário";
export const REF_DA_FALHA_DA_CONFIRMACAO = "confirmacao_de_horario";
const MINUTO = 60_000;
const DIA_MS = 24 * 60 * MINUTO;
/** Tempo para a Ravena ler a resposta que acabou de chegar e registrar na agenda. */
const ESPERA_A_RAVENA_MS = 10 * MINUTO;
const ORCAMENTO_DA_RODADA_MS = 50_000;

/** Minutos do dia, na hora do salão. O fim é o limite para recuperar atraso, não a hora prevista. */
const JANELA = {
  lembrete: { de: 17 * 60, ate: 20 * 60 },
  // Até as 10h: avisada depois disso, ela teria menos de duas horas para responder.
  aviso: { de: 8 * 60, ate: 10 * 60 },
  cancelamento: { de: 12 * 60, ate: 22 * 60 },
  // A exceção: lembrete a qualquer hora da véspera e cancelamento só na primeira hora do dia,
  // antes de o salão abrir. Depois disso ela pode já estar a caminho.
  lembreteNaVespera: { de: 8 * 60, ate: 20 * 60 },
  cancelamentoNoDia: { de: 8 * 60, ate: 9 * 60 },
};

export interface AgendamentoDaLinha {
  agendamento_id: string;
  cliente_id: string;
  nome: string;
  /** HH:MM */
  hora: string;
  status: string;
  /** "Shirley", "Maju" ou "Ana". Ausente = Shirley. */
  profissional?: string;
}
/** Uma cliente (um telefone) num dia: `GET /a-confirmar` da fresha_api. */
export interface LinhaDaAgenda {
  cliente: string;
  telefone: string | null;
  /** Cadastro da Fresha sem telefone, mas ligado a um contato do CRM. */
  contact_id?: string | null;
  /** Por qual WhatsApp falar com ela. Ausente = o da Shirley. */
  numero?: NumeroDeAtendimento;
  agendamentos: AgendamentoDaLinha[];
}

export type StatusDaPendencia =
  | "a_lembrar"
  | "lembrada"
  | "avisada"
  | "cancelando"
  | "confirmada"
  | "cancelada"
  | "sem_efeito"
  | "equipe";

export interface Pendencia {
  id: string;
  dia: string;
  cliente: string;
  hora: string;
  status: StatusDaPendencia;
  lembrete_em: string | null;
  aviso_em: string | null;
  prazo_em: string | null;
  ultimo_envio_em: string | null;
  mudou_em: string;
  motivo?: string | null;
  contact_id?: string | null;
  conversation_id?: string | null;
}

export type TipoDeEnvio = "lembrete" | "aviso" | "cancelamento" | "confirmacao";

/** O que aconteceu na conversa depois do lembrete. */
export interface Sinais {
  respondeuEm: Date | null;
  equipeFalou: boolean;
  /** Chegou mensagem de número que o WhatsApp escondeu: pode ser ela. */
  semIdentificar: boolean;
  avisoEntregue: boolean;
  canalEstavel: boolean;
}

export interface Portas {
  numero: NumeroDeAtendimento;
  /** O dia (AAAA-MM-DD) lembrado só na véspera. `null` = nenhum. */
  diaNaVespera: string | null;
  agora(): Date;
  esperar(ms: number): Promise<void>;
  canalPronto(): Promise<boolean>;
  agendaDoDia(dia: string): Promise<LinhaDaAgenda[]>;
  /** O agendamento lido um a um: a lista da Fresha demora de 1 a 3 s para refletir uma mudança. */
  statusAgora(agendamentoId: string): Promise<string>;
  diaPlanejado(dia: string): Promise<boolean>;
  abertas(): Promise<Pendencia[]>;
  /** Linha que já existe para a mesma cliente e dia não é tocada. */
  criar(novas: Pick<Pendencia, "dia" | "cliente" | "hora" | "status">[]): Promise<void>;
  ultimoEnvio(): Promise<{ id: string; em: Date } | null>;
  /** Só muda se a linha ainda estiver no status lido: `false` = outra rodada chegou antes. */
  mudar(linha: Pendencia, campos: Partial<Pendencia>): Promise<boolean>;
  sinais(linha: Pendencia): Promise<Sinais>;
  enviar(
    linha: Pendencia,
    agenda: LinhaDaAgenda,
    tipo: TipoDeEnvio,
    texto: string,
  ): Promise<{ ok: true } | { ok: false; motivo: string }>;
  /** Das linhas dadas, as que têm como ÚLTIMA resposta da cliente uma curtida no lembrete ou no aviso. */
  curtidas(linhas: Pendencia[]): Promise<string[]>;
  confirmar(agendamentoId: string): Promise<boolean>;
  cancelar(agendamentoId: string): Promise<boolean>;
  avisarEquipe(linha: Pendencia, titulo: string, corpo: string): Promise<void>;
}

export interface ResultadoDaRodada {
  lembretes: number;
  curtidas: number;
  avisos: number;
  cancelados: number;
  para_equipe: number;
}

/** Número estável de 0 a `teto - 1`: a mesma chave dá sempre o mesmo, e chaves vizinhas não se parecem. */
const sorteio = (chave: string, teto: number) =>
  createHash("sha256").update(chave).digest().readUInt32BE(0) % teto;

function noSalao(instante: Date): { dia: string; minutos: number } {
  const t = instante.toLocaleString("sv-SE", { timeZone: FUSO_DO_SALAO });
  return { dia: t.slice(0, 10), minutos: Number(t.slice(11, 13)) * 60 + Number(t.slice(14, 16)) };
}
/** O meio-dia do salão no mesmo dia: até lá ela pode responder ao aviso. */
const meioDiaDe = (em: Date) =>
  new Date(em.getTime() - (em.getTime() % MINUTO) + (JANELA.cancelamento.de - noSalao(em).minutos) * MINUTO);
/** As 8h do dia seguinte: o prazo de quem foi lembrada só na véspera. */
const oitoDeAmanha = (em: Date) =>
  new Date(meioDiaDe(em).getTime() + (24 * 60 - JANELA.cancelamento.de + JANELA.cancelamentoNoDia.de) * MINUTO);
const maisDias = (dia: string, n: number) =>
  new Date(Date.parse(`${dia}T00:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);

const CURTIDAS = new Set("👍❤🩷🧡💛💚💙🩵💜🤎🖤🩶🤍💖💗💓💞💕💘💝🙏👌✅☑✔🙌👏🤝💯🥰😍😘😊☺🤗😉😁😀😃😄🌷🌹🌸".match(/./gu));

/** A curtida que vale como "sim". Qualquer outra só conta como resposta, e a equipe decide. */
export const curtidaPositiva = (emoji: unknown): boolean =>
  typeof emoji === "string" && CURTIDAS.has(emoji.trim().replace(/[\u{1F3FB}-\u{1F3FF}\uFE0F]/gu, ""));

/** Quem ainda não confirmou. Um serviço confirmado vale para todos os da mesma pessoa no dia. */
export function semConfirmar(linha: LinhaDaAgenda): AgendamentoDaLinha[] {
  const confirmou = new Set(linha.agendamentos.filter((a) => a.status !== "UNCONFIRMED").map((a) => a.cliente_id));
  return linha.agendamentos.filter((a) => !confirmou.has(a.cliente_id));
}

const falada = (hora: string) => hora.replace(/^0/, "").replace(":00", "h").replace(":", "h");

/** "às 10h"; com mais de uma pessoa, "às 10h (Ana) e 10h30 (Bia)"; com duas profissionais, "às 10h e 14h". */
function horarios(pendentes: AgendamentoDaLinha[]): string {
  const pessoas = new Map<string, AgendamentoDaLinha>();
  for (const a of pendentes) {
    const chave = `${a.cliente_id}|${a.profissional ?? "Shirley"}`;
    const atual = pessoas.get(chave);
    if (!atual || a.hora < atual.hora) pessoas.set(chave, a);
  }
  const lista = [...pessoas.values()].sort((a, b) => a.hora.localeCompare(b.hora));
  const varias = new Set(lista.map((a) => a.cliente_id)).size > 1;
  const partes = [...new Set(lista.map((a) => falada(a.hora) + (varias && a.nome ? ` (${a.nome})` : "")))];
  return `às ${partes.length > 1 ? `${partes.slice(0, -1).join(", ")} e ${partes.at(-1)}` : partes[0]}`;
}

export function textoDe(tipo: TipoDeEnvio, dia: string, pendentes: AgendamentoDaLinha[], semente: string, naVespera = false): string {
  const umaSo = new Set(pendentes.map((a) => a.cliente_id)).size === 1;
  const nome = umaSo && pendentes[0]!.nome ? `, ${pendentes[0]!.nome}` : "";
  const semana = new Intl.DateTimeFormat("pt-BR", { weekday: "long", timeZone: "UTC" }).format(new Date(`${dia}T12:00:00Z`));
  const data = `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
  const quando = `*${semana}, dia ${data}, ${horarios(pendentes)}*`;
  if (tipo === "confirmacao") return `Prontinho${nome}! Está tudo certo com o seu agendamento: ${quando}. Te esperamos 🤎`;
  const ola = [`Oi${nome}! Tudo bem? 🤎`, `Olá${nome}! Tudo bem com você? 🤎`, `Oi${nome}, como você está? 🤎`][
    sorteio(`${semente}:${tipo}`, 3)
  ]!;
  if (tipo === "lembrete") {
    const comQuem = pendentes.every((a) => (a.profissional ?? "Shirley") === "Shirley") ? "com a Shirley" : "no Atemporal Salon";
    return [
      ola,
      `Passando para confirmar o seu horário ${naVespera ? "de amanhã " : ""}${comQuem}: ${quando}. Posso confirmar?`,
      naVespera
        ? "Caso não tenhamos a sua resposta até amanhã, às 8h, o seu horário será cancelado e a vaga passará para a lista de espera."
        : "Sem a sua confirmação, o horário será cancelado.",
      "E se acontecer algum imprevisto, me avisa por aqui, por gentileza, para conseguirmos passar a vaga para outra pessoa 🌷",
    ].join("\n\n");
  }
  if (tipo === "aviso") {
    return [
      ola,
      `Ainda não recebi a sua confirmação do horário de amanhã, ${quando}.`,
      "Se eu não tiver a sua resposta até o meio-dia de hoje, ele será cancelado automaticamente.",
      "Posso confirmar a sua presença?",
    ].join("\n\n");
  }
  return [
    ola,
    `Como não recebi a sua confirmação, o horário de ${naVespera ? "hoje" : "amanhã"}, ${quando}, foi cancelado.`,
    "Se quiser reagendar para outro momento, é só me mandar uma mensagem por aqui que eu vejo um horário disponível para você 🌷",
  ].join("\n\n");
}

const MOTIVOS: Record<string, string> = {
  respondeu_sem_confirmar: "Ela respondeu, mas o horário não ficou confirmado na agenda. Leia a conversa e confirme ou cancele.",
  curtida_sem_gravar: "Ela curtiu o lembrete, mas a Fresha não aceitou a confirmação. Confirme na agenda e avise a cliente.",
  equipe_falou: "Alguém da equipe falou com ela depois do lembrete, então a rotina parou. Confirme ou cancele na agenda.",
  sem_identificar: "Chegou mensagem de um número que o WhatsApp não identificou, e pode ser dela. Confira antes de cancelar.",
  aviso_nao_entregue: "O aviso não chegou ao celular dela. Tente por ligação antes de cancelar.",
  whatsapp_caiu: "O WhatsApp do salão caiu depois do aviso, e a resposta dela pode ter se perdido. Confira no celular.",
  sem_telefone: "O cadastro dela na Fresha não tem telefone, então nenhum lembrete saiu.",
  fora_da_janela: "A rotina não conseguiu agir no horário certo e não mandou mais nada. Fale com ela.",
  cancelamento_incerto: "O cancelamento na Fresha pode ter ficado pela metade. Confira na agenda.",
};

type Passo = TipoDeEnvio | "expirar";

function passoDe(l: Pendencia, agora: Date, diaNaVespera: string | null): Passo | null {
  const { dia: hoje, minutos } = noSalao(agora);
  if (l.dia === diaNaVespera && l.status === "a_lembrar") {
    if (hoje >= l.dia || minutos >= JANELA.lembreteNaVespera.ate) return "expirar";
    return minutos >= JANELA.lembreteNaVespera.de ? "lembrete" : null;
  }
  if (l.dia === diaNaVespera && l.status === "avisada") {
    if (hoje > l.dia || (hoje === l.dia && minutos >= JANELA.cancelamentoNoDia.ate)) return "expirar";
    return l.prazo_em && agora.getTime() >= Date.parse(l.prazo_em) ? "cancelamento" : null;
  }
  if (l.status === "a_lembrar") {
    const previsto = maisDias(l.dia, -2);
    if (hoje > previsto || minutos >= JANELA.lembrete.ate) return "expirar";
    return minutos >= JANELA.lembrete.de ? "lembrete" : null;
  }
  const vespera = maisDias(l.dia, -1);
  if (l.status === "lembrada") {
    if (hoje < vespera) return null;
    if (hoje > vespera || minutos >= JANELA.aviso.ate) return "expirar";
    return minutos >= JANELA.aviso.de ? "aviso" : null;
  }
  if (l.status === "avisada") {
    if (hoje > vespera || minutos >= JANELA.cancelamento.ate) return "expirar";
    return l.prazo_em && agora.getTime() >= Date.parse(l.prazo_em) ? "cancelamento" : null;
  }
  // Rodada que morreu no meio do cancelamento.
  return l.status === "cancelando" && agora.getTime() - Date.parse(l.mudou_em) > 5 * MINUTO ? "expirar" : null;
}

/** De 5 s a 5 min depois da hora cheia: ninguém começa a escrever às 17:00:00 todo dia. */
const atrasoDoDia = (hoje: string) => (5 + sorteio(hoje, 295)) * 1000;

/** Quando a próxima mensagem pode sair: depois da anterior, com um intervalo sorteado por mensagem. */
async function liberadoEm(p: Portas, agora: Date, [minimo, folga]: [number, number]): Promise<number> {
  const { dia, minutos } = noSalao(agora);
  const horaCheia = agora.getTime() - (agora.getTime() % MINUTO) - (minutos % 60) * MINUTO;
  const comeco = [JANELA.lembrete.de, JANELA.aviso.de].includes(minutos - (minutos % 60)) ? horaCheia + atrasoDoDia(dia) : 0;
  const ultimo = await p.ultimoEnvio();
  const vao = ultimo ? ultimo.em.getTime() + (minimo + sorteio(`${ultimo.id}:${ultimo.em.getTime()}`, folga)) * 1000 : 0;
  return Math.max(comeco, vao);
}

async function planejar(p: Portas): Promise<void> {
  const { dia: hoje, minutos } = noSalao(p.agora());
  const amanha = maisDias(hoje, 1);
  if (p.diaNaVespera === amanha && minutos >= JANELA.lembreteNaVespera.de && minutos < JANELA.lembreteNaVespera.ate) {
    await planejarDia(p, amanha);
  }
  if (minutos >= JANELA.lembrete.de && minutos < JANELA.lembrete.ate) await planejarDia(p, maisDias(hoje, 2));
}

async function planejarDia(p: Portas, dia: string): Promise<void> {
  if (await p.diaPlanejado(dia)) return;
  const novas = (await p.agendaDoDia(dia))
    .filter((linha) => (linha.numero ?? "shirley") === p.numero)
    .map((linha) => ({ linha, pendentes: semConfirmar(linha) }))
    .filter(({ pendentes }) => pendentes.length > 0)
    .map(({ linha, pendentes }) => ({
      dia,
      cliente: linha.cliente,
      hora: pendentes[0]!.hora,
      status: "a_lembrar" as const,
    }));
  if (novas.length > 0) await p.criar(novas);
}

export async function rodarConfirmacoes(p: Portas): Promise<ResultadoDaRodada> {
  const feito: ResultadoDaRodada = { lembretes: 0, curtidas: 0, avisos: 0, cancelados: 0, para_equipe: 0 };
  const inicio = p.agora().getTime();
  await planejar(p);

  const passarParaEquipe = async (l: Pendencia, motivo: string) => {
    if (!(await p.mudar(l, { status: "equipe", motivo }))) return;
    feito.para_equipe++;
    const data = `${l.dia.slice(8, 10)}/${l.dia.slice(5, 7)}`;
    await p.avisarEquipe(
      l,
      `${TITULO_DE_CONFIRMAR} de ${data} às ${falada(l.hora)}`,
      MOTIVOS[motivo] ?? `A mensagem de confirmação não saiu (${motivo}). Fale com ela por outro caminho.`,
    );
  };

  /** O dia dela lido agora: a lista diz quais são, e a consulta de cada um diz como está. */
  const lerAgora = async (l: Pendencia): Promise<LinhaDaAgenda | undefined> => {
    const lida = (await p.agendaDoDia(l.dia)).find((x) => x.cliente === l.cliente);
    const agendamentos: AgendamentoDaLinha[] = [];
    for (const a of lida?.agendamentos ?? []) {
      const status = await p.statusAgora(a.agendamento_id);
      if (status !== "CANCELLED") agendamentos.push({ ...a, status });
    }
    return lida && agendamentos.length > 0 ? { ...lida, agendamentos } : undefined;
  };

  // Curtida primeiro, e a qualquer hora: é resposta a ela, não disparo, e tem de valer antes do aviso.
  const esperando = (await p.abertas()).filter((l) => l.status === "lembrada" || l.status === "avisada");
  const curtiram = esperando.length > 0 ? await p.curtidas(esperando) : [];
  for (const l of esperando.filter((x) => curtiram.includes(x.id))) {
    const linha = await lerAgora(l);
    const pendentes = linha ? semConfirmar(linha) : [];
    if (!linha || pendentes.length === 0) continue; // o passo normal encerra a linha
    let todos = true;
    for (const a of pendentes) todos = (await p.confirmar(a.agendamento_id)) && todos;
    if (!todos) {
      await passarParaEquipe(l, "curtida_sem_gravar");
      continue;
    }
    if (!(await p.mudar(l, { status: "confirmada", motivo: "curtida" }))) continue;
    feito.curtidas++;
    await p.enviar(l, linha, "confirmacao", textoDe("confirmacao", l.dia, pendentes, l.id));
  }

  /** Adiadas nesta rodada: a próxima, daqui a um minuto, olha de novo. */
  const adiadas = new Set<string>();
  for (;;) {
    const agora = p.agora();
    const vez = (await p.abertas())
      .filter((l) => !adiadas.has(l.id))
      .sort((a, b) => `${a.dia}${a.hora}${a.id}`.localeCompare(`${b.dia}${b.hora}${b.id}`))
      .map((l) => ({ l, passo: passoDe(l, agora, p.diaNaVespera) }))
      .find((x) => x.passo !== null);
    if (!vez) return feito;
    const { l } = vez;
    const passo = vez.passo!;
    const naVespera = l.dia === p.diaNaVespera;

    if (passo !== "expirar") {
      const falta = (await liberadoEm(p, agora, naVespera && passo === "lembrete" ? [60, 180] : [30, 90])) - agora.getTime();
      if (agora.getTime() + Math.max(0, falta) - inicio > ORCAMENTO_DA_RODADA_MS) return feito;
      if (falta > 0) {
        await p.esperar(falta);
        // Outra rodada pode ter enviado durante a espera: escolhe a vez de novo.
        continue;
      }
      if (!(await p.canalPronto())) return feito;
    }

    const linha = await lerAgora(l);
    const pendentes = linha ? semConfirmar(linha) : [];
    if (!linha || pendentes.length === 0) {
      await p.mudar(l, { status: linha ? "confirmada" : "sem_efeito" });
      adiadas.add(l.id);
      continue;
    }
    if (l.cliente.startsWith("sem_telefone:") || passo === "expirar") {
      const motivo = l.cliente.startsWith("sem_telefone:") ? "sem_telefone" : "fora_da_janela";
      await passarParaEquipe(l, l.status === "cancelando" ? "cancelamento_incerto" : motivo);
      adiadas.add(l.id);
      continue;
    }

    if (passo !== "lembrete") {
      // Por último de propósito: é a leitura que mais muda, e nada demorado vem depois dela.
      const s = await p.sinais(l);
      if (s.respondeuEm && agora.getTime() - s.respondeuEm.getTime() < ESPERA_A_RAVENA_MS) {
        adiadas.add(l.id);
        continue;
      }
      const duvida =
        s.respondeuEm ? "respondeu_sem_confirmar"
        : s.equipeFalou ? "equipe_falou"
        : s.semIdentificar ? "sem_identificar"
        : passo === "cancelamento" && !s.canalEstavel ? "whatsapp_caiu"
        : passo === "cancelamento" && !s.avisoEntregue ? "aviso_nao_entregue"
        : null;
      if (duvida) {
        await passarParaEquipe(l, duvida);
        adiadas.add(l.id);
        continue;
      }
    }

    // O carimbo vem ANTES do envio: rodada repetida não manda em dobro.
    const em = p.agora();
    const carimbo = { ultimo_envio_em: em.toISOString() };
    const mudanca: Partial<Pendencia> =
      passo === "lembrete" && naVespera ?
        {
          ...carimbo,
          // Lembrete e aviso são a mesma mensagem.
          status: "avisada",
          lembrete_em: em.toISOString(),
          aviso_em: em.toISOString(),
          prazo_em: oitoDeAmanha(em).toISOString(),
        }
      : passo === "lembrete" ? { ...carimbo, status: "lembrada", lembrete_em: em.toISOString() }
      : passo === "aviso" ?
        {
          ...carimbo,
          status: "avisada",
          aviso_em: em.toISOString(),
          prazo_em: meioDiaDe(em).toISOString(),
        }
      : { ...carimbo, status: "cancelando" };
    if (!(await p.mudar(l, mudanca))) {
      adiadas.add(l.id);
      continue;
    }
    const atual: Pendencia = { ...l, ...mudanca };

    if (passo === "cancelamento") {
      let todos = true;
      for (const a of pendentes) todos = (await p.cancelar(a.agendamento_id)) && todos;
      if (!todos) {
        await passarParaEquipe(atual, "cancelamento_incerto");
        continue;
      }
      feito.cancelados++;
      await p.mudar(atual, { status: "cancelada" });
      await p.avisarEquipe(
        atual,
        `Vaga livre: ${l.dia.slice(8, 10)}/${l.dia.slice(5, 7)} ${horarios(pendentes)}`,
        "Cancelado por falta de confirmação. O horário já está livre na agenda para outra cliente.",
      );
    }

    const r = await p.enviar(atual, linha, passo as TipoDeEnvio, textoDe(passo as TipoDeEnvio, l.dia, pendentes, l.id, naVespera));
    if (passo === "cancelamento") continue;
    if (!r.ok) await passarParaEquipe(atual, r.motivo);
    else if (passo === "lembrete") feito.lembretes++;
    else feito.avisos++;
  }
}
