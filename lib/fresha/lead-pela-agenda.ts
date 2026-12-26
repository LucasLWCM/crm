import type { SupabaseClient } from "@supabase/supabase-js";

import { encontrarContatoPorTelefone, idsDoContatoEGemeos } from "@/lib/channels/contato-por-telefone";
import { env } from "@/lib/env";
import { CHAVE_DO_LEAD_VISTO, marcarParaLead } from "@/lib/escalacao/etiqueta-de-lead";
import { logger } from "@/lib/logger";

import { canaisDeAtendimento } from "./numero-do-salao";

/**
 * Agendamento feito direto na Fresha (pela equipe, ou pela cliente no site) também dá a etiqueta "Lead".
 * A agenda diz o que foi criado nas últimas 24 horas; aqui se acha a conversa e se deixa a mesma marca que
 * a assistente deixa. O de 24 horas atrás já foi visto muitas vezes: quem lembra é a própria conversa.
 */
export interface ConversaDaCliente {
  id: string;
  /** Criação do último agendamento que já rendeu a etiqueta. */
  visto: string | null;
}

export interface PortasDoLeadPelaAgenda {
  /** As conversas da cliente nos números de atendimento, da mais recente para a mais antiga. */
  conversas(cliente: string): Promise<ConversaDaCliente[]>;
  marcar(conversaId: string, criadoEm: string): Promise<boolean>;
  aoFalhar(erro: unknown): void;
}

export async function marcarLeadsDaAgenda(
  visitas: { cliente: string | null; criado_em?: string | null }[],
  p: PortasDoLeadPelaAgenda,
): Promise<{ marcadas: number; falhas: number }> {
  const feito = { marcadas: 0, falhas: 0 };
  const novas = new Map<string, string>();
  for (const v of visitas) {
    if (v.cliente && v.criado_em && v.criado_em > (novas.get(v.cliente) ?? "")) novas.set(v.cliente, v.criado_em);
  }
  for (const [cliente, criadoEm] of novas) {
    try {
      const conversas = await p.conversas(cliente);
      const visto = conversas.some((c) => c.visto && Date.parse(c.visto) >= Date.parse(criadoEm));
      if (!conversas[0] || visto) continue;
      if (await p.marcar(conversas[0].id, criadoEm)) feito.marcadas++;
      else feito.falhas++;
    } catch (erro) {
      p.aoFalhar(erro);
      feito.falhas++;
    }
  }
  return feito;
}

/** Sem a rotina que põe etiquetas, a marca ficaria parada na conversa: nada é marcado. */
export const leadPelaAgendaLigado = () => env.ETIQUETA_DE_ESPERA === "ligado";

export function portasDoLeadPelaAgenda(admin: SupabaseClient, organizationId: string): PortasDoLeadPelaAgenda {
  let canais: Promise<string[]> | undefined;
  return {
    conversas: async (cliente) => {
      canais ??= canaisDeAtendimento(admin, organizationId).then((cs) => cs.map((c) => c.id));
      const contato = cliente.startsWith("contato:")
        ? cliente.slice("contato:".length)
        : (await encontrarContatoPorTelefone(admin, organizationId, `+${cliente}`))?.id;
      if (!contato) return [];
      const { data, error } = await admin
        .from("conversations")
        .select("id, metadata")
        .eq("organization_id", organizationId)
        .eq("is_group", false)
        .in("channel_session_id", await canais)
        .in("contact_id", await idsDoContatoEGemeos(admin, organizationId, contato))
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .limit(20);
      if (error) throw new Error(error.message);
      return (data ?? []).map((c) => ({
        id: c.id as string,
        visto: ((c.metadata as Record<string, unknown> | null)?.[CHAVE_DO_LEAD_VISTO] as string | undefined) ?? null,
      }));
    },
    marcar: (id, criadoEm) => marcarParaLead(admin, organizationId, id, criadoEm),
    aoFalhar: (erro) =>
      logger.warn("[lead-pela-agenda] agendamento ficou para a próxima rodada", {
        organization_id: organizationId,
        erro: erro instanceof Error ? erro.message : String(erro),
      }),
  };
}
