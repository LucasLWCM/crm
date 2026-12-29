/**
 * As contas do painel de Desempenho do salão. A agenda vem da Fresha e o WhatsApp vem do banco
 * (`fn_painel_do_salao_whatsapp`); aqui só se somam, dividem e comparam.
 *
 * Datas são dias civis do salão, `AAAA-MM-DD`, com as duas pontas dentro.
 */
import type { Visita } from "@/lib/fresha/funil-pela-agenda";

import type { ResumoDasRecuperadas } from "./recuperadas";

export const COMPARACOES = ["mes_anterior", "periodo_anterior", "ano_anterior", "nenhuma"] as const;
export type Comparacao = (typeof COMPARACOES)[number];
export type Atalho = "este_mes" | "mes_passado" | "ultimos_7" | "ultimos_30";
export const MAXIMO_DE_DIAS_DO_PAINEL = 92;

export interface Periodo {
  de: string;
  ate: string;
}

export interface ResumoDaAgenda {
  agendamentos: number;
  atendimentos: number;
  faltas: number;
  valor_centavos: number;
  ticket_medio_centavos: number | null;
  /** Faltas sobre o que já se resolveu (atendidas + faltas); horário futuro não entra. */
  taxa_de_faltas: number | null;
}

export interface ResumoDoWhatsapp {
  chamaram: number;
  respondidas: number;
  agendaram: number;
  compareceram: number;
  espera_mediana_s: number | null;
  /** Dia da primeira mensagem guardada: antes dele não há o que comparar. */
  desde: string | null;
}

export interface PainelDoSalao {
  periodo: Periodo;
  comparado: Periodo | null;
  agenda: { atual: ResumoDaAgenda; anterior: ResumoDaAgenda | null };
  whatsapp: { atual: ResumoDoWhatsapp; anterior: ResumoDoWhatsapp | null };
  recuperadas: ResumoDasRecuperadas;
}

const DIA_MS = 86_400_000;
const DIAS_POR_CONSULTA = 31;

const somarDias = (dia: string, n: number) =>
  new Date(Date.parse(`${dia}T00:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);

function ultimoDiaDoMes(ano: number, mes: number): number {
  return new Date(Date.UTC(ano, mes, 0)).getUTCDate();
}

function voltarMeses(dia: string, meses: number, fimDeMes: boolean): string {
  const [ano, mes, d] = dia.split("-").map(Number) as [number, number, number];
  const total = ano * 12 + (mes - 1) - meses;
  const novoAno = Math.floor(total / 12);
  const novoMes = (total % 12) + 1;
  const ultimo = ultimoDiaDoMes(novoAno, novoMes);
  const novoDia = fimDeMes ? ultimo : Math.min(d, ultimo);
  return `${novoAno}-${String(novoMes).padStart(2, "0")}-${String(novoDia).padStart(2, "0")}`;
}

export function diasDoPeriodo(de: string, ate: string): number {
  return Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / DIA_MS) + 1;
}

export function periodoDoAtalho(atalho: Atalho, hoje: string): Periodo {
  const primeiro = `${hoje.slice(0, 7)}-01`;
  if (atalho === "este_mes") return { de: primeiro, ate: hoje };
  if (atalho === "mes_passado") return { de: voltarMeses(primeiro, 1, false), ate: somarDias(primeiro, -1) };
  return { de: somarDias(hoje, atalho === "ultimos_7" ? -6 : -29), ate: hoje };
}

export function periodoComparado(de: string, ate: string, comparacao: Comparacao): Periodo | null {
  if (comparacao === "nenhuma") return null;
  if (comparacao === "periodo_anterior") return { de: somarDias(de, -diasDoPeriodo(de, ate)), ate: somarDias(de, -1) };
  const meses = comparacao === "ano_anterior" ? 12 : 1;
  const mesInteiro = de.endsWith("-01") && somarDias(ate, 1).endsWith("-01");
  return { de: voltarMeses(de, meses, false), ate: voltarMeses(ate, meses, mesInteiro) };
}

export function janelasDeConsulta(de: string, ate: string): Periodo[] {
  const janelas: Periodo[] = [];
  for (let inicio = de; inicio <= ate; inicio = somarDias(inicio, DIAS_POR_CONSULTA)) {
    const fim = somarDias(inicio, DIAS_POR_CONSULTA - 1);
    janelas.push({ de: inicio, ate: fim < ate ? fim : ate });
  }
  return janelas;
}

/** A Fresha devolve uma linha por serviço; a cliente que fez dois na mesma visita é um atendimento. */
export function resumoDaAgenda(visitas: Visita[]): ResumoDaAgenda {
  const ids = (lista: Visita[]) => new Set(lista.map((v) => v.agendamento_id));
  const concluidas = visitas.filter((v) => v.status === "COMPLETED");
  const atendidos = ids(concluidas);
  const faltas = [...ids(visitas.filter((v) => v.status === "NO_SHOW"))].filter((id) => !atendidos.has(id)).length;
  const valor = concluidas.reduce((soma, v) => soma + v.preco_centavos, 0);
  const resolvidos = atendidos.size + faltas;
  return {
    agendamentos: ids(visitas.filter((v) => v.status !== "CANCELLED")).size,
    atendimentos: atendidos.size,
    faltas,
    valor_centavos: valor,
    ticket_medio_centavos: atendidos.size ? Math.round(valor / atendidos.size) : null,
    taxa_de_faltas: resolvidos ? faltas / resolvidos : null,
  };
}

export function variacao(atual: number | null, anterior: number | null): number | null {
  return atual === null || !anterior ? null : (atual - anterior) / anterior;
}
