import { FUSO_DO_SALAO } from "./confirmacao-de-horario";
import type { NumeroDeAtendimento } from "./numero-do-salao";

/**
 * AVISOS DA GERÊNCIA — a régua, sem banco e sem rede.
 *
 * Conversa que foi para a equipe, ou horário que a rotina não conseguiu resolver, vira uma mensagem curta no
 * WhatsApp da gerência: quem é, o contato e por quê. Uma por episódio; de noite, espera a manhã.
 */
/** Todo aviso à gerência começa com isto: é como se sabe que ele chegou entre uma pergunta e um "sim". */
export const MARCA_DO_AVISO = "🔔";
export const JANELA_DOS_AVISOS_MS = 12 * 3_600_000;
const POR_RODADA = 3;
const HORARIO = { de: 7, ate: 22 };

export interface AvisoPendente {
  /** Id da mensagem: o mesmo aviso nunca sai duas vezes. */
  id: string;
  /** `null` = foi para atendente; senão, o título do problema. */
  problema: string | null;
  nome: string | null;
  telefone: string | null;
  numero: NumeroDeAtendimento | null;
  porque: string;
}

export interface PortasDosAvisos {
  agora(): Date;
  canalPronto(): Promise<boolean>;
  /** Os que ainda não saíram e continuam esperando alguém, do mais antigo para o mais novo. */
  pendentes(desde: string): Promise<AvisoPendente[]>;
  enviar(id: string, texto: string): Promise<boolean>;
}

const comoTelefone = (t: string) => t.replace(/^\+?55(\d{2})(\d{4,5})(\d{4})$/, "+55 $1 $2-$3");

export function textoDoAviso(a: AvisoPendente): string {
  const nome = a.nome?.trim() || "Uma cliente";
  const onde = a.numero === "salao" ? " no WhatsApp do salão" : a.numero === "shirley" ? " no WhatsApp da Shirley" : "";
  return [
    a.problema === null
      ? `${MARCA_DO_AVISO} *${nome}* foi para atendente${onde} e está aguardando atendimento.`
      : `${MARCA_DO_AVISO} *${a.problema}*${a.nome?.trim() ? `\nCliente: ${nome}` : ""}`,
    a.problema === null ? `*Motivo:* ${a.porque}` : a.porque,
    a.telefone && `Contato: ${comoTelefone(a.telefone)}`,
  ].filter(Boolean).join("\n\n");
}

export async function rodarAvisos(p: PortasDosAvisos): Promise<{ avisos: number; falhas: number }> {
  const feito = { avisos: 0, falhas: 0 };
  const hora = Number(p.agora().toLocaleString("sv-SE", { timeZone: FUSO_DO_SALAO }).slice(11, 13));
  if (hora < HORARIO.de || hora >= HORARIO.ate || !(await p.canalPronto())) return feito;
  const pendentes = await p.pendentes(new Date(p.agora().getTime() - JANELA_DOS_AVISOS_MS).toISOString());
  for (const a of pendentes.slice(0, POR_RODADA)) {
    if (await p.enviar(a.id, textoDoAviso(a))) feito.avisos++;
    else feito.falhas++;
  }
  return feito;
}
