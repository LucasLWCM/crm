import type { SupabaseClient } from "@supabase/supabase-js";

import { iaDesligada } from "@/lib/channels/ia-desligada";

/**
 * Dois WhatsApps, uma agenda: o da Shirley só mexe na agenda dela, e o do salão atende Shirley, Maju e
 * Ana. Quem diz qual é qual é a marca `agenda: "salao"` no canal, posta por
 * `scripts/seed-atemporal-ia.ts --numero=salao`. Canal sem marca é o da Shirley, a regra mais restrita.
 */
export type NumeroDeAtendimento = "shirley" | "salao";

export const MARCA_DO_SALAO = { agenda: "salao" } as const;

export function numeroDoCanal(metadata: unknown): NumeroDeAtendimento {
  return (metadata as { agenda?: unknown } | null)?.agenda === MARCA_DO_SALAO.agenda ? "salao" : "shirley";
}

/** Lança quando não consegue ler: sem saber o número, a assistente do salão marcaria só com a Shirley. */
export async function numeroDaConversa(
  admin: SupabaseClient,
  organizationId: string,
  conversaId: string,
): Promise<NumeroDeAtendimento> {
  const { data: conversa, error } = await admin
    .from("conversations")
    .select("channel_session_id")
    .eq("organization_id", organizationId)
    .eq("id", conversaId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!conversa?.channel_session_id) return "shirley";
  const { data: canal, error: erroDoCanal } = await admin
    .from("channel_sessions")
    .select("metadata")
    .eq("organization_id", organizationId)
    .eq("id", conversa.channel_session_id)
    .maybeSingle();
  if (erroDoCanal) throw new Error(erroDoCanal.message);
  return numeroDoCanal(canal?.metadata);
}

export interface CanalDeAtendimento {
  id: string;
  status: string;
  last_status_change_at: string | null;
  numero: NumeroDeAtendimento;
  /** A equipe desligou a assistente neste número: ninguém marca pela conversa. */
  iaDesligada: boolean;
}

/** O WhatsApp do salão (pela marca) e os canais em que uma assistente publicada atende. */
export async function canaisDeAtendimento(admin: SupabaseClient, organizationId: string): Promise<CanalDeAtendimento[]> {
  const { data: versoes, error } = await admin
    .from("ai_agent_versions")
    .select("channel_session_id")
    .eq("organization_id", organizationId)
    .eq("status", "published")
    .not("channel_session_id", "is", null);
  if (error) throw new Error(error.message);
  const comAssistente = new Set((versoes ?? []).map((v) => v.channel_session_id as string));
  const { data: canais, error: erroDosCanais } = await admin
    .from("channel_sessions")
    .select("id, status, last_status_change_at, metadata")
    .eq("organization_id", organizationId)
    .is("archived_at", null);
  if (erroDosCanais) throw new Error(erroDosCanais.message);
  return (canais ?? []).filter((c) => comAssistente.has(c.id as string) || numeroDoCanal(c.metadata) === "salao").map((c) => ({
    id: c.id as string,
    status: c.status as string,
    last_status_change_at: c.last_status_change_at as string | null,
    numero: numeroDoCanal(c.metadata),
    iaDesligada: iaDesligada(c.metadata),
  }));
}
