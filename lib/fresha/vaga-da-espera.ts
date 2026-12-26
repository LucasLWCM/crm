import type { NumeroDeAtendimento } from "./numero-do-salao";
import { FUSO_DO_SALAO } from "./confirmacao-de-horario";

/**
 * VAGA DA LISTA DE ESPERA — a régua, sem banco e sem rede.
 *
 * Quando um horário que servia para alguém da lista de espera da Fresha FICA livre, a rotina oferece para
 * a primeira da fila, uma cliente por vez nos dois números, e espera 30 minutos antes de chamar a próxima.
 *
 * Só o que ficou livre depois de a rotina conhecer aquele pedido conta: horário que já estava vago, ela
 * recusou ou não quis ao entrar na lista. Quem marca é a assistente, com o "sim" dela e a agenda relida.
 */
const MINUTO = 60_000;
const ESPERA_DA_RESPOSTA_MS = 30 * MINUTO;
/** Respondeu dentro do prazo: a assistente ainda está fechando com ela. */
const ESPERA_DA_CONVERSA_MS = 60 * MINUTO;
/** A vaga tem de aparecer em duas rodadas: remarcar na Fresha solta e ocupa o horário em segundos. */
const VAGA_FIRME_MS = 4 * MINUTO;
const ANTECEDENCIA_MS = 2 * 60 * MINUTO;
const ENTRE_OFERTAS_PARA_A_MESMA_MS = 24 * 60 * MINUTO;
/** A agenda lê 30 dias à frente (`BUSCA_ABERTURA_DIAS`): o último dia acabou de aparecer, não de vagar. */
const ULTIMO_DIA_LIDO_MS = 30 * 24 * 60 * MINUTO;
const JANELA = { de: "08:00", ate: "20:00" };

export interface Vaga {
  profissional_id: string;
  profissional: string;
  /** AAAA-MM-DD */
  dia: string;
  /** HH:MM */
  hora: string;
}

/** `GET /vagas-da-espera` da fresha_api, por ordem de chegada. */
export interface EsperaNaAgenda {
  espera_id: string;
  telefone: string | null;
  nome: string;
  numero: NumeroDeAtendimento;
  servicos: string[];
  vagas: Vaga[];
}

export interface LinhaDaEspera {
  id: string;
  espera_id: string;
  status: "esperando" | "oferecida" | "encerrada";
  /** As vagas da última leitura, como `profissional|dia|hora`. */
  livres: string[];
  /** As que ficaram livres depois do primeiro registro, e quando. */
  abertas: Record<string, string>;
  dias_oferecidos: string[];
  oferta: string | null;
  oferecida_em: string | null;
}

export interface PortasDaVaga {
  agora(): Date;
  esperas(): Promise<EsperaNaAgenda[]>;
  /** As que ainda não foram encerradas. */
  linhas(): Promise<LinhaDaEspera[]>;
  criar(novas: Omit<LinhaDaEspera, "id">[]): Promise<void>;
  gravar(linha: LinhaDaEspera, campos: Partial<LinhaDaEspera>): Promise<void>;
  /** Ela escreveu depois da oferta? */
  respondeu(linha: LinhaDaEspera): Promise<boolean>;
  /** `false` = WhatsApp fora do ar ou conversa com a equipe: o "sim" dela ficaria sem resposta. */
  podeFalar(espera: EsperaNaAgenda): Promise<boolean>;
  enviar(
    linha: LinhaDaEspera,
    espera: EsperaNaAgenda,
    vaga: Vaga,
    texto: string,
  ): Promise<{ ok: true } | { ok: false; motivo: string }>;
}

export interface ResultadoDasVagas {
  vagas_abertas: number;
  ofertas: number;
  falhas: number;
}

const chaveDe = (v: Vaga) => `${v.profissional_id}|${v.dia}|${v.hora}`;
const noSalao = (ms: number) => new Date(ms).toLocaleString("sv-SE", { timeZone: FUSO_DO_SALAO }).replace(" ", "T").slice(0, 16);

const minutos = (hora: string) => Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3));

/** Horário a menos de meia hora de um que já estava livre: mudou o encaixe (alguém marcou ao lado), não vagou nada. */
function jaCabia(chave: string, antes: string[]): boolean {
  const [prof, dia, hora] = chave.split("|") as [string, string, string];
  return antes.some((a) => {
    const [p, d, h] = a.split("|") as [string, string, string];
    return p === prof && d === dia && Math.abs(minutos(h) - minutos(hora)) < 30;
  });
}

export function textoDaVaga(e: Pick<EsperaNaAgenda, "nome" | "servicos" | "numero">, v: Vaga): string {
  const semana = new Intl.DateTimeFormat("pt-BR", { weekday: "long", timeZone: "UTC" }).format(new Date(`${v.dia}T12:00:00Z`));
  const hora = v.hora.replace(/^0/, "").replace(":00", "h").replace(":", "h");
  const quando = `${semana === "sábado" ? "no" : "na"} *${semana}, dia ${v.dia.slice(8, 10)}/${v.dia.slice(5, 7)}, às ${hora}*`;
  const servicos = e.servicos.map((s) => s.trim().toLowerCase());
  const para = servicos.length > 1 ? `${servicos.slice(0, -1).join(", ")} e ${servicos.at(-1)}` : servicos[0];
  return [
    `Oi${e.nome ? `, ${e.nome}` : ""}! Aqui é a Ravena, do Atemporal Salon 🤎`,
    `Você está na nossa lista de espera e vagou um horário com a ${v.profissional} ${quando}, para ${para}.`,
    "Posso reservar para você? Me responde assim que puder, por gentileza, porque a vaga segue a ordem da lista 🌷",
  ].join("\n\n");
}

export async function rodarVagas(p: PortasDaVaga): Promise<ResultadoDasVagas> {
  const feito: ResultadoDasVagas = { vagas_abertas: 0, ofertas: 0, falhas: 0 };
  const esperas = await p.esperas();
  const linhas = new Map((await p.linhas()).map((l) => [l.espera_id, l]));
  const agora = p.agora().getTime();
  const agoraIso = new Date(agora).toISOString();

  const ultimoDia = noSalao(agora + ULTIMO_DIA_LIDO_MS).slice(0, 10);

  const novas: Omit<LinhaDaEspera, "id">[] = [];
  for (const e of esperas) {
    const livres = e.vagas.map(chaveDe);
    const linha = linhas.get(e.espera_id);
    if (!linha) {
      novas.push({
        espera_id: e.espera_id, status: "esperando", livres, abertas: {}, dias_oferecidos: [], oferta: null, oferecida_em: null,
      });
      continue;
    }
    const abertas = Object.fromEntries(
      livres.flatMap((v) => {
        const desde = linha.abertas[v] ?? (v.split("|")[1]! >= ultimoDia || jaCabia(v, linha.livres) ? null : agoraIso);
        return desde ? [[v, desde]] : [];
      }),
    );
    if (livres.join() === linha.livres.join()) continue;
    feito.vagas_abertas += Object.keys(abertas).filter((v) => !linha.abertas[v]).length;
    await p.gravar(linha, { livres, abertas });
  }
  if (novas.length > 0) await p.criar(novas);

  const ativas = new Set(esperas.map((e) => e.espera_id));
  for (const l of linhas.values()) if (!ativas.has(l.espera_id)) await p.gravar(l, { status: "encerrada" });

  for (const l of linhas.values()) {
    if (l.status !== "oferecida") continue;
    const passou = agora - Date.parse(l.oferecida_em!);
    const aindaLivre = l.livres.includes(l.oferta!);
    if (aindaLivre && passou < ESPERA_DA_RESPOSTA_MS) return feito;
    if (aindaLivre && passou < ESPERA_DA_CONVERSA_MS && (await p.respondeu(l))) return feito;
    await p.gravar(l, { status: "esperando" });
  }

  const hora = noSalao(agora).slice(11);
  if (hora < JANELA.de || hora >= JANELA.ate) return feito;
  const cedoDemais = noSalao(agora + ANTECEDENCIA_MS);

  for (const e of esperas) {
    const l = linhas.get(e.espera_id);
    if (!l || !e.telefone || l.status !== "esperando") continue;
    if (l.oferecida_em && agora - Date.parse(l.oferecida_em) < ENTRE_OFERTAS_PARA_A_MESMA_MS) continue;
    const [vaga] = e.vagas
      .filter((v) => {
        const desde = l.abertas[chaveDe(v)];
        return (
          desde && agora - Date.parse(desde) >= VAGA_FIRME_MS && `${v.dia}T${v.hora}` >= cedoDemais && !l.dias_oferecidos.includes(v.dia)
        );
      })
      .sort((a, b) => `${a.dia}${a.hora}`.localeCompare(`${b.dia}${b.hora}`));
    if (!vaga || !(await p.podeFalar(e))) continue;

    // Registrada antes de sair: se a rodada morrer no meio, a dúvida vira silêncio, nunca mensagem em dobro.
    await p.gravar(l, {
      status: "oferecida", oferta: chaveDe(vaga), oferecida_em: agoraIso, dias_oferecidos: [...l.dias_oferecidos, vaga.dia],
    });
    const r = await p.enviar(l, e, vaga, textoDaVaga(e, vaga));
    if (r.ok) feito.ofertas++;
    else {
      feito.falhas++;
      await p.gravar(l, { status: "esperando" });
    }
    // Uma tentativa por rodada, mesmo quando falha.
    return feito;
  }
  return feito;
}
