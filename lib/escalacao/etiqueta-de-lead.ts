import type { SupabaseClient } from "@supabase/supabase-js";

import { patchDaConversa } from "@/lib/conversations/patch-da-conversa";
import { logger } from "@/lib/logger";

/**
 * ETIQUETA DE LEAD — quem agendou, com a assistente ou com a equipe, ganha a etiqueta "Lead" no WhatsApp
 * Business. O que a equipe marca na Fresha chega por `lib/fresha/lead-pela-agenda.ts`.
 *
 * O agendamento só deixa uma marca na conversa; quem fala com o WhatsApp é a rodada do cron
 * `etiqueta-de-espera`, que já mexe nas etiquetas do mesmo número. A etiqueta é posta uma vez por
 * agendamento: a equipe pode tirá-la que ela não volta sozinha. Ela já existe nos celulares do salão e
 * não é criada aqui.
 */
/** A chave deste módulo em `conversations.metadata`. */
export const CHAVE_DO_LEAD = "etiqueta_de_lead";
/** Criação do último agendamento que já rendeu a etiqueta: o mesmo não a põe duas vezes. */
export const CHAVE_DO_LEAD_VISTO = "lead_visto_em";
const NOME = "lead";
/** Conversa sem endereço ou celular sem a etiqueta: a marca não fica para sempre. */
const DESISTE_MS = 24 * 3_600_000;

export interface ConversaAgendada {
  id: string;
  /** Endereço no WhatsApp. `null` = ainda desconhecido. */
  chatId: string | null;
  em: string;
}

export interface PortasDoLead {
  agora(): Date;
  agendadas(): Promise<ConversaAgendada[]>;
  etiquetas(): Promise<{ id: string; nome: string }[]>;
  doChat(chatId: string): Promise<string[]>;
  /** Grava a lista INTEIRA de etiquetas da conversa. */
  gravarNoChat(chatId: string, ids: string[]): Promise<void>;
  /** Tira a marca da conversa. */
  concluir(conversa: ConversaAgendada): Promise<void>;
  aoFalhar(conversaId: string, erro: unknown): void;
}

export async function rodarEtiquetaDeLead(p: PortasDoLead): Promise<{ leads: number; falhas: number }> {
  const feito = { leads: 0, falhas: 0 };
  const agendadas = await p.agendadas();
  const vencida = (c: ConversaAgendada) => !(p.agora().getTime() - Date.parse(c.em) < DESISTE_MS);
  for (const c of agendadas.filter(vencida)) await p.concluir(c);

  const conversas = agendadas.filter((c) => c.chatId && !vencida(c));
  if (conversas.length === 0) return feito;
  const etiqueta = (await p.etiquetas()).find((e) => e.nome.trim().toLowerCase() === NOME)?.id;
  if (!etiqueta) return { ...feito, falhas: 1 };

  for (const c of conversas) {
    try {
      const ids = await p.doChat(c.chatId!);
      if (ids.includes(etiqueta)) {
        await p.concluir(c);
        feito.leads++;
      } else {
        // O WhatsApp leva alguns segundos para devolvê-la na leitura: a próxima rodada confirma.
        await p.gravarNoChat(c.chatId!, [...ids, etiqueta]);
      }
    } catch (erro) {
      p.aoFalhar(c.id, erro);
      feito.falhas++;
    }
  }
  return feito;
}

/**
 * Nunca lança: o horário já está marcado, e a etiqueta não pode fazer a cliente ouvir que deu errado.
 * `criadoEm`: quando o agendamento foi criado; sem ele, agora.
 */
export async function marcarParaLead(
  admin: SupabaseClient,
  organizationId: string,
  conversationId: string,
  criadoEm?: string,
): Promise<boolean> {
  const em = new Date().toISOString();
  try {
    const r = await patchDaConversa(admin, {
      organizationId,
      conversationId,
      gravar: { [CHAVE_DO_LEAD]: { em }, [CHAVE_DO_LEAD_VISTO]: criadoEm ?? em },
    });
    if (!r.ok) throw new Error(r.motivo === "falha" ? r.mensagem : r.motivo);
    return true;
  } catch (erro) {
    logger.warn("[etiqueta-de-lead] agendamento sem etiqueta", {
      organization_id: organizationId,
      conversation_id: conversationId,
      erro: erro instanceof Error ? erro.message : String(erro),
    });
    return false;
  }
}
