/**
 * Tabelas que o modo `consulta` do tempo real sabe acompanhar, e a coluna que diz "mudou".
 *
 * `created_at` = só a linha nova aparece (a tabela não carimba alteração). Tabela sem carimbo nenhum
 * (`conversation_participants`) fica de fora: quem a cobre é a recarga de segurança das telas.
 */
export const TABELAS_CONSULTAVEIS = {
  ai_agent_runs: "created_at",
  ai_knowledge_sources: "updated_at",
  calendar_appointments: "updated_at",
  conversation_notes: "created_at",
  conversations: "updated_at",
  crm_lead_activities: "created_at",
  crm_leads: "updated_at",
  followup_delivery_events: "created_at",
  messages: "updated_at",
  user_organizations: "updated_at",
  voice_calls: "updated_at",
} as const satisfies Record<string, "created_at" | "updated_at">;

export type TabelaConsultavel = keyof typeof TABELAS_CONSULTAVEIS;

export function ehTabelaConsultavel(t: string): t is TabelaConsultavel {
  return Object.hasOwn(TABELAS_CONSULTAVEIS, t);
}
