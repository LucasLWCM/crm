import { FUSO_DO_SALAO } from "./confirmacao-de-horario";
import type { CanalDeAtendimento, NumeroDeAtendimento } from "./numero-do-salao";
import { interpretar, type MensagemDaEquipe } from "./orcamento-de-mechas";
import { lerOrdemDaRavena, type OrdemDaRavena } from "./ordem-da-ravena";

/**
 * ORDENS DO GERENTE — a régua, sem banco, sem rede e sem IA.
 *
 * O número de gerente pede a agenda, manda desmarcar um período e manda perguntar a uma cliente se ela pode
 * vir em outro horário. Só na agenda da Shirley.
 *
 * A IA só traduz a frase em campos. Quem acha as clientes é a agenda, e a prévia mostra exatamente quem será
 * tocada e com que texto: nada chega a uma cliente nem muda na Fresha sem o "sim" sobre a última prévia.
 *
 * Também liga e desliga a Ravena (`ordem-da-ravena.ts`), na hora e sem prévia. Desligada, ela para com as
 * clientes; estas ordens não passam pelo atendimento e continuam valendo.
 */
const MINUTO = 60_000;
const ESPERA_DA_TRANSCRICAO_MS = 10 * MINUTO;
/** Depois disso a agenda já pode ser outra: pede de novo. */
const VALIDADE_DA_PREVIA_MS = 2 * 60 * MINUTO;
/** Sem resposta, o pedido some: aberto para sempre, ele disputaria as respostas dos orçamentos. */
const ABANDONO_MS = { incompleta: VALIDADE_DA_PREVIA_MS, a_confirmar: 24 * 60 * MINUTO };
const ENVIOS_POR_RODADA = 3;
const ENTRE_ENVIOS_MS = 8_000;
/** Tempo para a assistente mudar o horário depois da resposta da cliente. */
const ESPERA_A_RAVENA_MS = 15 * MINUTO;
const ESPERA_A_CLIENTE_MS = 60 * MINUTO;
const DIAS_DA_LISTA = 7;
/** Ligar ou desligar vale para agora: pedido que chegou atrasado pode desfazer o que já mudaram no CRM. */
const VALIDADE_DE_LIGAR_MS = 30 * MINUTO;
/** Mensagem mais velha que isso não é mais lida como ordem. */
export const JANELA_DAS_ORDENS_MS = 24 * 60 * MINUTO;

export interface Pedido {
  tipo: "agenda" | "desmarcar" | "adiantar" | "reabrir" | "outro";
  /** AAAA-MM-DD */
  dia: string | null;
  /** Só para listar mais de um dia. */
  ate_dia: string | null;
  /** HH:MM, inclusive. */
  de: string | null;
  /** HH:MM, exclusive. */
  ate: string | null;
  cliente: string | null;
  hora_da_cliente: string | null;
  novo_dia: string | null;
  nova_hora: string | null;
  /** O motivo, já escrito para a cliente ler. */
  explicacao: string | null;
  outra_profissional: boolean;
}

export interface EventoDaAgenda {
  appointmentId: string;
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  start: string;
  serviceName: string | null;
  systemStatus: string;
}

export interface Alvo {
  cliente_id: string;
  ids: string[];
  hora: string;
  resultado: "avisada" | "feita" | "mudou" | "sem_mensagem" | "sem_cancelar" | null;
}

export interface Ordem {
  id: string;
  mensagem_id: string;
  /** `ignorada` = não era com a gerência; `resposta` = "sim", "não" ou correção de uma ordem. */
  tipo: Pedido["tipo"] | "ignorada" | "resposta";
  status: "incompleta" | "a_confirmar" | "executando" | "aguardando" | "feita" | "cancelada";
  /** Some quando a ordem termina: pode citar o nome da cliente. */
  pedido: Pedido | null;
  alvos: Alvo[];
  previas: string[];
  previa_em: string | null;
  enviada_em: string | null;
  conversation_id: string | null;
  avisada_em: string | null;
  para_dia: string | null;
  para_hora: string | null;
}

export interface Visita {
  cliente_id: string;
  nome: string;
  telefone: string | null;
  dia: string;
  hora: string;
  servicos: string[];
  ids: string[];
  status: string;
}

export interface PortasDasOrdens {
  agora(): Date;
  esperar(ms: number): Promise<void>;
  canalPronto(): Promise<boolean>;
  /** As mensagens da gerência ainda não registradas, da mais antiga para a mais nova. */
  novas(): Promise<MensagemDaEquipe[]>;
  /** `null` = outra rodada já pegou esta mensagem. */
  registrar(msg: MensagemDaEquipe, tipo: Ordem["tipo"], status: Ordem["status"], pedido: Pedido | null): Promise<Ordem | null>;
  abertas(): Promise<Ordem[]>;
  gravar(ordem: Ordem, campos: Partial<Ordem>): Promise<void>;
  /** O mesmo número também responde os orçamentos de mechas. */
  orcamentos(): Promise<{ perguntas: string[]; aberto: boolean; aConfirmar: boolean }>;
  /** Um aviso saiu entre essa mensagem nossa e esse instante. */
  avisoDepoisDe(mensagemId: string | undefined, ate: string): Promise<boolean>;
  ler(texto: string, anterior: Pedido | null): Promise<Pedido | null>;
  /** Os números em que a Ravena atende, e se está ligada em cada um. */
  ravena(): Promise<Pick<CanalDeAtendimento, "numero" | "iaDesligada">[]>;
  mudarRavena(ligar: boolean, numero: NumeroDeAtendimento | null): Promise<{ mudou: boolean; conversas: number }>;
  /** Só a agenda da Shirley. */
  agenda(de: string, ate: string): Promise<EventoDaAgenda[]>;
  /** Por que essa cliente não cabe nesse dia e hora. `null` = cabe. */
  encaixe(agendamentoId: string, dia: string, hora: string): Promise<string | null>;
  fechar(dia: string, de: string, ate: string): Promise<void>;
  reabrir(dia: string): Promise<number>;
  cancelar(agendamentoId: string): Promise<boolean>;
  situacao(agendamentoId: string): Promise<{ inicio: string; cancelado: boolean }>;
  /** A última mensagem da cliente depois da pergunta. */
  respondeuEm(ordem: Ordem): Promise<string | null>;
  idPara(dona: string, chave: string): string;
  falarComGerente(id: string, texto: string): Promise<boolean>;
  falarComCliente(ordem: Ordem, id: string, visita: Visita, texto: string): Promise<{ ok: true; conversation_id: string } | { ok: false }>;
}

export interface ResultadoDasOrdens {
  ordens: number;
  clientes: number;
  falhas: number;
}

const semAcento = (t: string) => t.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
const ORDEM = /\b(agend|desmar(c|qu)|cancel|adiant|antecip|remar(c|qu)|atras(a|e|ar)\b|reabr|atend(o|e|er|emos)\b|clientes\b|horarios\b)/;
const DESISTE = /^(nao(,? (manda|mande|envia|envie|quero|precisa|faz|faca)( mais)?)?|cancela( isso)?|esquece|deixa( (pra|para) la| quieto)?|para|pare)$/;

/** "Pode desmarcar todas": com a prévia na frente dela, é um sim. Qualquer palavra a mais vira correção. */
const CONFIRMA = /^(sim|pode|ok|isso|confirmo)( (sim|pode|ok|isso|desmarcar|desmarca|cancelar|cancela|avisar|avisa|perguntar|pergunta|adiantar|adianta|mandar|manda|todas|elas|ela|por favor))+$/;

/** Barra a conversa comum antes da IA: só o que tem cara de ordem é lido por ela. */
export const pareceOrdem = (texto: string) => ORDEM.test(semAcento(texto));

const DIA = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

/** O que a IA devolve é texto solto: campo fora do formato vira ausente, e a rotina pergunta. */
export function limparPedido(p: Pedido): Pedido {
  const dia = (v: string | null) => (v && DIA.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) ? v : null);
  const hora = (v: string | null) => (v && HORA.test(v) ? v : null);
  const texto = (v: string | null) => v?.replace(/\s+/g, " ").trim().slice(0, 300) || null;
  return {
    ...p,
    dia: dia(p.dia), ate_dia: dia(p.ate_dia), novo_dia: dia(p.novo_dia),
    de: hora(p.de), ate: hora(p.ate), hora_da_cliente: hora(p.hora_da_cliente), nova_hora: hora(p.nova_hora),
    cliente: texto(p.cliente), explicacao: texto(p.explicacao),
  };
}

const noSalao = (d: Date) => d.toLocaleString("sv-SE", { timeZone: FUSO_DO_SALAO }).replace(" ", "T").slice(0, 16);
const maisDias = (dia: string, n: number) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const h = (hora: string) => hora.replace(/^0/, "").replace(":00", "h").replace(":", "h");
const diaMes = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
const semana = (dia: string) => new Intl.DateTimeFormat("pt-BR", { weekday: "long", timeZone: "UTC" }).format(new Date(`${dia}T12:00:00Z`));
const apelido = (dia: string, hoje: string) => (dia === hoje ? "hoje" : dia === maisDias(hoje, 1) ? "amanhã" : null);
const dataPorExtenso = (dia: string, hoje: string) => [apelido(dia, hoje), semana(dia), diaMes(dia)].filter(Boolean).join(", ");
const quandoParaCliente = (dia: string, hora: string, hoje: string) =>
  `*${apelido(dia, hoje) ?? `${semana(dia)}, dia ${diaMes(dia)}`}, às ${h(hora)}*`;
const quantas = (n: number) => `*${n} ${n === 1 ? "cliente" : "clientes"}*`;
const linha = (v: Pick<Visita, "hora" | "nome">) => `${h(v.hora)} · ${v.nome}`;
const citar = (texto: string) => texto.replace(/^(?=.)/gm, "> ");
const frase = (t: string | null) => (t ? ` ${t}${/[.!?]$/.test(t) ? "" : "."}` : "");

function periodo(p: Pedido): string {
  const [de, ate] = [p.de ?? "00:00", p.ate ?? "23:59"];
  const ateOFim = ate >= "18:00";
  if (de <= "09:00" && ateOFim) return "o dia todo";
  if (de <= "09:00" && ate >= "12:00" && ate <= "13:00") return "de manhã";
  if (de >= "12:00" && de <= "13:00" && ateOFim) return "à tarde";
  return ateOFim ? `a partir das ${h(de)}` : de <= "09:00" ? `até as ${h(ate)}` : `das ${h(de)} às ${h(ate)}`;
}

/** Uma linha por cliente e hora, com os serviços juntos. */
function visitas(eventos: EventoDaAgenda[]): Visita[] {
  const porChave = new Map<string, Visita>();
  for (const e of [...eventos].sort((a, b) => a.start.localeCompare(b.start))) {
    if (e.systemStatus === "CANCELLED") continue;
    const cliente_id = String(e.customerId ?? `avulsa:${e.appointmentId}`);
    const [dia, hora] = [e.start.slice(0, 10), e.start.slice(11, 16)];
    const chave = `${cliente_id}|${dia}|${hora}`;
    const v = porChave.get(chave) ?? {
      cliente_id, nome: (e.customerName ?? "").trim() || "Cliente sem nome", telefone: e.customerPhone || null,
      dia, hora, servicos: [], ids: [], status: e.systemStatus,
    };
    const servico = (e.serviceName ?? "").trim();
    if (servico && !v.servicos.includes(servico)) v.servicos.push(servico);
    if (!v.ids.includes(String(e.appointmentId))) v.ids.push(String(e.appointmentId));
    porChave.set(chave, v);
  }
  return [...porChave.values()];
}

const PODE_MEXER = new Set(["CONFIRMED", "UNCONFIRMED"]);

const doPedido = (v: Visita, p: Pedido) => {
  const nome = semAcento(v.nome).split(/\s+/);
  const pedidos = semAcento(p.cliente ?? "").split(/\s+/).filter(Boolean);
  return (
    v.hora >= (p.de ?? "00:00") && v.hora < (p.ate ?? "24:00") &&
    (!p.hora_da_cliente || v.hora === p.hora_da_cliente) &&
    pedidos.every((parte) => nome.some((n) => n.startsWith(parte)))
  );
};

const ABERTURA = (nome: string) => `Oi, ${nome.split(/\s+/)[0]}! Aqui é a Ravena, do Atemporal Salon 🤎`;

export const textoDeDesmarcar = (v: Pick<Visita, "nome" | "dia" | "hora">, explicacao: string | null, hoje: string) =>
  [
    ABERTURA(v.nome),
    `Infelizmente precisamos desmarcar o seu horário com a Shirley ${quandoParaCliente(v.dia, v.hora, hoje)}.${frase(explicacao)}`,
    "Pedimos desculpas pelo transtorno. Qual dia e horário ficam bons para você? Já deixo remarcado 🌷",
  ].join("\n\n");

export const textoDeAdiantar = (v: Pick<Visita, "nome" | "dia" | "hora">, dia: string, hora: string, explicacao: string | null, hoje: string) =>
  [
    ABERTURA(v.nome),
    `O seu horário com a Shirley está marcado para ${quandoParaCliente(v.dia, v.hora, hoje)}.${frase(explicacao)}`,
    `Você conseguiria vir ${quandoParaCliente(dia, hora, hoje)}? Se puder, me responde aqui que eu já mudo. Se não der, fica tudo como está 🌷`,
  ].join("\n\n");

const WHATSAPP: Record<NumeroDeAtendimento, string> = { shirley: "WhatsApp da Shirley", salao: "WhatsApp do salão" };

function estadoDaRavena(canais: Pick<CanalDeAtendimento, "numero" | "iaDesligada">[]): string {
  const onde = (desligada: boolean) => canais.filter((c) => c.iaDesligada === desligada).map((c) => `*${WHATSAPP[c.numero]}*`).join(" e no ");
  const [ligada, desligada] = [onde(false), onde(true)];
  return [ligada && `Estou atendendo as clientes no ${ligada}.`, desligada && `Estou desligada no ${desligada}: lá só a equipe responde.`].filter(Boolean).join("\n");
}

const COMO_LIGAR = "Para me desligar, mande _desliga a Ravena_. Para eu voltar, _liga a Ravena_. Se for em um número só, diga _da Shirley_ ou _do salão_.";
const RESPOSTA_COM_A_EQUIPE = "Estou desligada no WhatsApp da Shirley: quem vai responder a cliente e marcar na Fresha é a equipe.";

const NAO_ENTENDI = [
  "Não entendi o que é para fazer, então não fiz nada. Posso:",
  "• mostrar a agenda: _quais são os agendamentos de hoje?_\n• desmarcar: _desmarque as clientes de hoje à tarde porque a Shirley ficou doente_\n• adiantar: _pergunte se a Maria das 16h pode vir às 14h_\n• reabrir: _reabra a agenda de hoje_\n• ligar ou desligar o atendimento: _desliga a Ravena_",
].join("\n\n");
const FIM_DA_PREVIA = "Posso mandar? Responda *sim*, ou me diga o que mudar.";

type Resposta = { texto: string } & Partial<Ordem> & { status: Ordem["status"] };

export async function rodarOrdens(p: PortasDasOrdens): Promise<ResultadoDasOrdens> {
  const feito: ResultadoDasOrdens = { ordens: 0, clientes: 0, falhas: 0 };
  if (!(await p.canalPronto())) return feito;
  const novas = await p.novas();
  const abertas = await p.abertas();
  if (novas.length === 0 && abertas.length === 0) return feito;

  const local = () => noSalao(p.agora());
  const hoje = () => local().slice(0, 10);
  const dizer = async (id: string, texto: string) => {
    if (!(await p.falarComGerente(id, texto))) feito.falhas++;
  };

  const montar = async (x: Pedido): Promise<Resposta> => {
    const agora = local();
    const dia = x.dia ?? hoje();

    if (x.tipo === "agenda") {
      const ultimo = [dia, x.ate_dia ?? dia].sort().at(-1)!;
      const ate = ultimo < maisDias(dia, DIAS_DA_LISTA - 1) ? ultimo : maisDias(dia, DIAS_DA_LISTA - 1);
      const todas = visitas(await p.agenda(dia, ate)).filter((v) => doPedido(v, x));
      const blocos: string[] = [];
      for (let d = dia; d <= ate; d = maisDias(d, 1)) {
        const doDia = todas.filter((v) => v.dia === d);
        if (d !== dia && doDia.length === 0) continue;
        blocos.push(
          `*Agenda da Shirley: ${dataPorExtenso(d, hoje())}*`,
          doDia.map((v) => `${linha(v)}${v.servicos.length ? ` · ${v.servicos.join(", ")}` : ""}${v.status === "CONFIRMED" ? " ✅" : ""}`).join("\n") ||
            "Nenhuma cliente marcada.",
        );
      }
      const n = new Set(todas.map((v) => `${v.dia}|${v.cliente_id}`)).size;
      if (n > 0) blocos.push(`${n} ${n === 1 ? "cliente" : "clientes"}.${todas.some((v) => v.status === "CONFIRMED") ? " ✅ = já confirmou." : ""}`);
      return { texto: blocos.join("\n\n"), status: "feita" };
    }

    if (x.tipo === "reabrir") {
      const n = await p.reabrir(dia);
      const qual = dataPorExtenso(dia, hoje());
      return {
        texto: n > 0
          ? `Reabri a agenda da Shirley de *${qual}*. Volto a oferecer os horários livres. Se tiver bloqueio feito na Fresha, ele continua.`
          : `A agenda de *${qual}* não estava fechada por mim. Se tiver bloqueio na Fresha, tire por lá.`,
        status: "feita",
      };
    }

    if (!x.dia && x.tipo === "desmarcar") return { texto: "De qual dia? Me responda, por exemplo, _hoje à tarde_ ou _dia 30_.", status: "incompleta" };
    if (dia < hoje()) return { texto: `O dia ${diaMes(dia)} já passou. De qual dia é?`, status: "incompleta" };
    if (x.tipo === "adiantar" && !x.cliente && !x.hora_da_cliente) return { texto: "Qual cliente? Me diga o nome ou o horário dela.", status: "incompleta" };

    const futuras = visitas(await p.agenda(dia, dia)).filter((v) => doPedido(v, x) && `${v.dia}T${v.hora}` > agora);
    const alcancaveis = futuras.filter((v) => v.telefone && PODE_MEXER.has(v.status));
    const fora = futuras.filter((v) => !alcancaveis.includes(v));
    const deFora = fora.map((v) => `${linha(v)} (${v.telefone ? "já chegou ou já teve baixa" : "sem telefone"})`).join("\n");
    const qual = dataPorExtenso(dia, hoje());
    if (alcancaveis.length === 0) {
      return {
        texto: [
          `Não achei ${x.cliente ? `*${x.cliente}*` : "nenhuma cliente"} para mexer na agenda da Shirley de *${qual}*, daqui para a frente.`,
          deFora && `Estas eu não consigo avisar:\n${deFora}`,
          "Se for outro dia, horário ou nome, me diga.",
        ].filter(Boolean).join("\n\n"),
        status: "incompleta",
      };
    }
    const semRavena = (await p.ravena()).some((c) => c.numero === "shirley" && c.iaDesligada) && RESPOSTA_COM_A_EQUIPE;
    const umaSo = x.tipo === "adiantar" || x.cliente !== null || x.hora_da_cliente !== null;
    if (umaSo && alcancaveis.length > 1) {
      return { texto: `Achei mais de uma em *${qual}*:\n\n${alcancaveis.map(linha).join("\n")}\n\nQual delas? Me diga o horário e o nome.`, status: "incompleta" };
    }

    if (x.tipo === "adiantar") {
      const v = alcancaveis[0]!;
      const para = x.novo_dia ?? v.dia;
      if (!x.nova_hora) return { texto: `Para que horas eu pergunto se *${v.nome}* (${h(v.hora)}) pode vir?`, status: "incompleta" };
      const recusa =
        `${para}T${x.nova_hora}` === `${v.dia}T${v.hora}` ? "Ela já está nesse horário." : await p.encaixe(v.ids[0]!, para, x.nova_hora);
      if (recusa) return { texto: `Não dá para passar *${v.nome}* para ${dataPorExtenso(para, hoje())}, às ${h(x.nova_hora)}. ${recusa}\n\nQual outro horário?`, status: "incompleta" };
      return {
        texto: [`Vou perguntar para *${v.nome}*, que está ${qual}, às ${h(v.hora)}:`, citar(textoDeAdiantar(v, para, x.nova_hora, x.explicacao, hoje())), "O horário dela só muda se ela aceitar.", semRavena, FIM_DA_PREVIA].filter(Boolean).join("\n\n"),
        status: "a_confirmar",
        alvos: [{ cliente_id: v.cliente_id, ids: v.ids, hora: v.hora, resultado: null }],
        para_dia: para,
        para_hora: x.nova_hora,
      };
    }

    // Quem tem dois horários no período recebe uma mensagem só.
    const alvos: Alvo[] = [];
    for (const v of alcancaveis) {
      const dela = alvos.find((a) => a.cliente_id === v.cliente_id);
      if (dela) dela.ids.push(...v.ids.filter((id) => !dela.ids.includes(id)));
      else alvos.push({ cliente_id: v.cliente_id, ids: [...v.ids], hora: v.hora, resultado: null });
    }
    return {
      texto: [
        `Vou desmarcar ${quantas(alvos.length)} da Shirley, *${qual}*${umaSo ? "" : `, ${periodo(x)}`}:`,
        alcancaveis.map(linha).join("\n"),
        deFora && `Não mexo nestas, avise por aí:\n${deFora}`,
        "A mensagem para cada uma, com o nome e o horário dela:",
        citar(textoDeDesmarcar(alcancaveis[0]!, x.explicacao, hoje())),
        !x.explicacao && "Vai sem motivo. Se quiser contar o porquê, me diga.",
        !umaSo && "Também paro de oferecer esse período para outras clientes.",
        semRavena,
        FIM_DA_PREVIA,
      ].filter(Boolean).join("\n\n"),
      status: "a_confirmar",
      alvos,
    };
  };

  const propor = async (o: Ordem, msg: MensagemDaEquipe, x: Pedido, antes = "") => {
    let r: Resposta;
    try {
      r = await montar(x);
    } catch {
      feito.falhas++;
      r = { texto: "Não consegui ler a agenda da Fresha agora, então não fiz nada. Mande o pedido de novo daqui a pouco, por gentileza.", status: "cancelada" };
    }
    const { texto, ...campos } = r;
    const id = p.idPara(o.id, `previa:${msg.id}`);
    // Grava antes de enviar: o "sim" em cima de prévia que a ordem não conhece ficaria sem dona.
    await p.gravar(o, {
      alvos: [],
      ...campos,
      pedido: r.status === "feita" || r.status === "cancelada" ? null : x,
      previas: [...o.previas.filter((i) => i !== id), id],
      previa_em: p.agora().toISOString(),
    });
    feito.ordens++;
    await dizer(id, antes + texto);
  };

  const ligarOuDesligar = async (msg: MensagemDaEquipe, o: OrdemDaRavena | "duvida"): Promise<string> => {
    if (o === "duvida") return [estadoDaRavena(await p.ravena()), COMO_LIGAR].join("\n\n");
    if (p.agora().getTime() - Date.parse(msg.em) > VALIDADE_DE_LIGAR_MS) {
      return ["Esse pedido demorou para chegar até mim, então não mudei nada.", estadoDaRavena(await p.ravena()), COMO_LIGAR].join("\n\n");
    }
    const { mudou, conversas } = await p.mudarRavena(o.ligar, o.numero);
    return [
      mudou ? (o.ligar ? "Pronto, voltei! 🤎" : "Pronto, parei de atender 🤎") : "Já estava assim 🤎",
      estadoDaRavena(await p.ravena()),
      conversas > 0 && `Vou conferir ${conversas === 1 ? "a conversa" : `as ${conversas} conversas`} desse período e retomar o que ficou pendente.`,
      !o.ligar && "Com você eu continuo por aqui: pode me pedir a agenda e o resto normalmente. Quando quiser que eu volte, mande _liga a Ravena_.",
    ].filter(Boolean).join("\n\n");
  };

  const tratar = async (msg: MensagemDaEquipe) => {
    const texto = (msg.texto ?? "").trim();
    const responder = async (t: string) => {
      if (await p.registrar(msg, "resposta", "feita", null)) await dizer(p.idPara(msg.id, "ordem"), t);
    };
    const ignorar = () => p.registrar(msg, "ignorada", "feita", null);

    const orcamento = await p.orcamentos();
    if (msg.citada && orcamento.perguntas.includes(msg.citada)) return ignorar();
    const daRavena = lerOrdemDaRavena(texto);
    if (daRavena) {
      // Registra antes de agir: repetida, a ordem desfaria o que mudaram no CRM nesse meio-tempo.
      if (!(await p.registrar(msg, "resposta", "feita", null))) return;
      let resposta: string;
      try {
        resposta = await ligarOuDesligar(msg, daRavena);
        feito.ordens++;
      } catch {
        feito.falhas++;
        resposta = "Não consegui confirmar se mudou. Confira o botão da Ravena no topo do CRM, por gentileza.";
      }
      return dizer(p.idPara(msg.id, "ordem"), resposta);
    }
    const aberta = abertas.find((o) => o.status === "incompleta" || o.status === "a_confirmar");
    const emCima = Boolean(aberta && msg.citada && aberta.previas.includes(msg.citada));
    const ordem = pareceOrdem(texto);
    const desiste = DESISTE.test(semAcento(texto).replace(/[.!]+$/, ""));
    const sim =
      msg.curtida ||
      interpretar(texto) === "sim" ||
      (aberta?.status === "a_confirmar" && CONFIRMA.test(semAcento(texto).replace(/[^a-z]+/g, " ").trim()));

    if (sim || desiste) {
      // Em cima de outra conversa, ou sem nada para confirmar: não é com a gerência.
      if (!aberta || (msg.citada && !emCima) || (msg.curtida && !emCima)) return ignorar();
      if (!msg.citada && orcamento.aConfirmar) {
        return responder("Tem um orçamento e um pedido da agenda esperando a sua resposta. Responda *em cima da mensagem* de qual é, por gentileza 🤎");
      }
      if (!msg.citada && (await p.avisoDepoisDe(aberta.previas.at(-1), msg.em))) {
        return responder("Mandei um aviso depois daquele pedido, e não quero confundir. Se a resposta é para o pedido, responda *em cima da mensagem* dele, por gentileza 🤎");
      }
      if (desiste) {
        await p.gravar(aberta, { status: "cancelada", pedido: null });
        return responder("Certo, não fiz nada 🤎");
      }
      if (aberta.status === "incompleta") return responder("Ainda falta uma informação para esse pedido. Me responda a última pergunta, por gentileza.");
      if (msg.citada && msg.citada !== aberta.previas.at(-1)) {
        return responder("Esse pedido já mudou. Responda *sim* em cima da última mensagem sobre ele, por gentileza.");
      }
      if (!aberta.previa_em || msg.em <= aberta.previa_em || p.agora().getTime() - Date.parse(aberta.previa_em) > VALIDADE_DA_PREVIA_MS) {
        await p.gravar(aberta, { status: "cancelada", pedido: null });
        return responder("Já faz tempo que mostrei esse pedido e a agenda pode ter mudado, então não fiz nada. Mande de novo, por gentileza.");
      }
      if (!(await p.registrar(msg, "resposta", "feita", null))) return;
      await p.gravar(aberta, { status: "executando" });
      if (!horaDeFalarComCliente(local())) await dizer(p.idPara(msg.id, "ordem"), "Combinado! Mando às 8h, para não chegar de noite para elas 🤎");
      return;
    }

    if (aberta?.status === "incompleta" && orcamento.aberto && !msg.citada && !ordem && texto) {
      return responder("Isso é sobre a agenda ou sobre um orçamento? Responda *em cima da mensagem* de qual é, por gentileza 🤎");
    }
    if (!texto || (!ordem && !emCima && (!aberta || orcamento.aberto))) return ignorar();
    const lido = await p.ler(texto, aberta?.pedido ?? null);
    const x = lido && limparPedido(lido);
    if (!x || x.tipo === "outro") {
      // Conversa solta com um pedido aberto ("obrigada") não precisa de resposta.
      return ordem || emCima ? responder(NAO_ENTENDI) : ignorar();
    }
    if (x.outra_profissional) return responder("Por enquanto eu só mexo na agenda da Shirley por aqui. As outras, só na Fresha.");

    if (aberta && aberta.tipo === x.tipo) {
      if (await p.registrar(msg, "resposta", "feita", null)) await propor(aberta, msg, x);
      return;
    }
    const nova = await p.registrar(msg, x.tipo, "incompleta", x);
    if (!nova) return;
    let antes = "";
    if (aberta && (x.tipo === "desmarcar" || x.tipo === "adiantar")) {
      await p.gravar(aberta, { status: "cancelada", pedido: null });
      antes = "Deixei o pedido anterior de lado, sem fazer nada.\n\n";
    }
    abertas.push(nova);
    await propor(nova, msg, x, antes);
  };

  const desmarcar = async (o: Ordem) => {
    const x = o.pedido!;
    const dia = x.dia!;
    const periodoTodo = x.cliente === null && x.hora_da_cliente === null;
    // Antes de tudo: horário que vaga é oferecido à lista de espera em minutos.
    if (periodoTodo) await p.fechar(dia, x.de ?? "00:00", x.ate ?? "23:59");
    const atuais = visitas(await p.agenda(dia, dia));
    let envios = 0;
    for (let i = 0; i < o.alvos.length; i++) {
      const alvo = o.alvos[i]!;
      if (alvo.resultado && alvo.resultado !== "avisada") continue;
      const anotar = async (resultado: Alvo["resultado"]) => p.gravar(o, { alvos: o.alvos.map((a, j) => (j === i ? { ...a, resultado } : a)) });
      const dela = atuais.filter((v) => v.ids.some((id) => alvo.ids.includes(id)));
      if (alvo.resultado === null) {
        const v = dela[0];
        if (!v || v.hora !== alvo.hora || `${v.dia}T${v.hora}` <= local() || !v.telefone || !PODE_MEXER.has(v.status)) {
          await anotar("mudou");
          continue;
        }
        if (envios >= ENVIOS_POR_RODADA) return;
        if (envios++ > 0) await p.esperar(ENTRE_ENVIOS_MS);
        // Avisa antes de cancelar: cancelada sem saber, ela viria até o salão.
        const r = await p.falarComCliente(o, p.idPara(o.id, `cliente:${alvo.cliente_id}`), v, textoDeDesmarcar(v, x.explicacao, hoje()));
        if (!r.ok) {
          feito.falhas++;
          await anotar("sem_mensagem");
          continue;
        }
        await anotar("avisada");
        feito.clientes++;
      }
      let tudo = true;
      for (const id of new Set(dela.flatMap((v) => v.ids.filter((x) => alvo.ids.includes(x))))) tudo = (await p.cancelar(id)) && tudo;
      if (!tudo) feito.falhas++;
      await anotar(tudo ? "feita" : "sem_cancelar");
    }

    const nome = (a: Alvo) => atuais.find((v) => v.cliente_id === a.cliente_id)?.nome ?? "cliente";
    const problemas = o.alvos.flatMap((a) => {
      const quem = linha({ hora: a.hora, nome: nome(a) });
      if (a.resultado === "mudou") return [`${quem}: mudou de horário ou já não estava mais marcada. Não mexi.`];
      if (a.resultado === "sem_mensagem") return [`${quem}: a mensagem não saiu, então o horário continua marcado. Avise por aí.`];
      if (a.resultado === "sem_cancelar") return [`${quem}: avisei, mas a Fresha não desmarcou. Desmarque por lá.`];
      return [];
    });
    const entraram = periodoTodo
      ? atuais.filter((v) => doPedido(v, x) && `${v.dia}T${v.hora}` > local() && v.telefone && PODE_MEXER.has(v.status) && !o.alvos.some((a) => v.ids.some((id) => a.ids.includes(id))))
      : [];
    const n = o.alvos.filter((a) => a.resultado === "feita").length;
    await dizer(
      p.idPara(o.id, "fim"),
      [
        n > 0 ? `Pronto! Avisei e desmarquei ${quantas(n)} 🤎` : "Não desmarquei ninguém.",
        problemas.join("\n"),
        entraram.length > 0 && `Estas foram marcadas depois da prévia e continuam na agenda:\n${entraram.map(linha).join("\n")}`,
        periodoTodo && "Parei de oferecer esse período. Para voltar, me peça: _reabra a agenda desse dia_. Na Fresha ele aparece livre: se a equipe marca por lá, bloqueie também.",
      ].filter(Boolean).join("\n\n"),
    );
    await p.gravar(o, { status: "feita", pedido: null });
  };

  const perguntar = async (o: Ordem) => {
    const [alvo, x] = [o.alvos[0]!, o.pedido!];
    const v = visitas(await p.agenda(x.dia ?? hoje(), x.dia ?? hoje())).find((y) => y.ids.includes(alvo.ids[0]!));
    const passou = `${o.para_dia}T${o.para_hora}` <= local();
    const recusa = !v || v.hora !== alvo.hora ? "O horário dela mudou depois da prévia." : passou ? "Esse horário já passou." : await p.encaixe(alvo.ids[0]!, o.para_dia!, o.para_hora!);
    const encerrar = async (texto: string) => {
      await dizer(p.idPara(o.id, "fim"), texto);
      await p.gravar(o, { status: "feita", pedido: null });
    };
    if (recusa) return encerrar(`Não perguntei para a cliente das ${h(alvo.hora)}. ${recusa}`);
    const r = await p.falarComCliente(o, p.idPara(o.id, `cliente:${alvo.cliente_id}`), v!, textoDeAdiantar(v!, o.para_dia!, o.para_hora!, x.explicacao, hoje()));
    if (!r.ok) {
      feito.falhas++;
      return encerrar(`A mensagem para *${v!.nome}* não saiu. O horário dela continua às ${h(alvo.hora)}. Pergunte por aí, por gentileza.`);
    }
    feito.clientes++;
    await p.gravar(o, { status: "aguardando", enviada_em: p.agora().toISOString(), conversation_id: r.conversation_id });
    await dizer(p.idPara(o.id, "perguntei"), `Perguntei para *${v!.nome}*. Te aviso quando ela responder 🤎`);
  };

  const acompanhar = async (o: Ordem) => {
    const alvo = o.alvos[0]!;
    const novo = `${o.para_dia}T${o.para_hora}`;
    const quem = `A cliente das ${h(alvo.hora)}`;
    const s = await p.situacao(alvo.ids[0]!);
    const encerrar = () => p.gravar(o, { status: "feita", pedido: null });
    if (s.cancelado || s.inicio === novo) {
      await dizer(p.idPara(o.id, "fim"), s.cancelado ? `${quem} não está mais marcada na agenda.` : `${quem} aceitou! Já mudei para ${dataPorExtenso(o.para_dia!, hoje())}, às ${h(o.para_hora!)} 🤎`);
      return encerrar();
    }
    if (!o.avisada_em) {
      const resposta = await p.respondeuEm(o);
      const desde = p.agora().getTime() - Date.parse(resposta ?? o.enviada_em!);
      const passou = novo <= local();
      if (passou || desde > (resposta ? ESPERA_A_RAVENA_MS : ESPERA_A_CLIENTE_MS)) {
        await p.gravar(o, { avisada_em: p.agora().toISOString() });
        await dizer(
          p.idPara(o.id, "sem-mudanca"),
          resposta
            ? `${quem} respondeu, mas o horário não mudou. Dê uma olhada na conversa dela, por gentileza.`
            : `${quem} ainda não respondeu. O horário dela continua o mesmo.`,
        );
      }
    }
    if (novo <= local()) await encerrar();
  };

  for (const o of abertas) {
    if (o.status !== "incompleta" && o.status !== "a_confirmar") continue;
    if (p.agora().getTime() - Date.parse(o.previa_em ?? "") <= ABANDONO_MS[o.status]) continue;
    await p.gravar(o, { status: "cancelada", pedido: null });
  }
  for (const msg of novas) {
    if (msg.transcrevendo && p.agora().getTime() - Date.parse(msg.em) < ESPERA_DA_TRANSCRICAO_MS) break;
    await tratar(msg);
  }
  for (const o of abertas) {
    if (o.status === "aguardando") await acompanhar(o);
    else if (o.status === "executando" && horaDeFalarComCliente(local())) await (o.tipo === "desmarcar" ? desmarcar(o) : perguntar(o));
  }
  return feito;
}

const horaDeFalarComCliente = (local: string) => local.slice(11, 13) >= "08" && local.slice(11, 13) < "21";
