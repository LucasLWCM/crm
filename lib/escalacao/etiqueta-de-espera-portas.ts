import type { SupabaseClient } from "@supabase/supabase-js";

import {
  CHANNEL_SESSION_REF_COLUMNS,
  DEFAULT_CHANNEL_PROVIDER,
  getAdapter,
  resolveSessionRef,
  type ChannelProvider,
  type ChannelSessionRef,
} from "@/lib/channels";
import { chatIdDoContato, type ContatoDaFoto } from "@/lib/contacts/chat-id-do-contato";
import { patchDaConversa } from "@/lib/conversations/patch-da-conversa";
import { RECUSA_DO_ATENDIMENTO_AUTOMATIZADO } from "@/lib/lgpd/recusa-registrada";
import { logger } from "@/lib/logger";

import { CHAVE_DA_ETIQUETA, type ConversaNaEspera, type MarcaDaEtiqueta, type PortasDaEtiqueta } from "./etiqueta-de-espera";
import { CHAVE_DO_LEAD, type ConversaAgendada, type PortasDoLead } from "./etiqueta-de-lead";
import { devolverAtendimentoAoAgente } from "./retomada";

/** O mundo real da etiqueta de espera: banco e WhatsApp Business. */
const ATOR = { type: "webhook_source", id: "cron:etiqueta-de-espera" } as const;
const ABERTAS = new Set(["open", "pending", "claimed", "ai_handling"]);
/** Vermelho-claro na paleta do WhatsApp. */
const COR = 3;

type Canal = ChannelSessionRef & { id: string };
/** O WhatsApp guarda a etiqueta pelo endereço `@lid`: posta em outro, ela não aparece na conversa. */
function enderecoDaEtiqueta(contato: ContatoDaFoto | null): string | null {
  const chatId = contato ? chatIdDoContato(contato) : null;
  return chatId?.endsWith("@lid") ? chatId : null;
}
interface Linha {
  id: string;
  status: string;
  bot_silenced_until: string | null;
  metadata: Record<string, unknown> | null;
  contacts: (ContatoDaFoto & { ai_opt_out: boolean }) | null;
}

/** Os números conectados que têm etiqueta para oferecer. */
export async function canaisComEtiqueta(admin: SupabaseClient, organizationId: string): Promise<Canal[]> {
  const { data, error } = await admin
    .from("channel_sessions")
    .select(`id, ${CHANNEL_SESSION_REF_COLUMNS}`)
    .eq("organization_id", organizationId)
    .eq("status", "WORKING")
    .is("archived_at", null);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as Canal[]).filter((c) => {
    const a = getAdapter((c.provider ?? DEFAULT_CHANNEL_PROVIDER) as ChannelProvider);
    return Boolean(a.listLabels && a.createLabel && a.listChatLabels && a.setChatLabels);
  });
}

export function portasDaEtiqueta(
  admin: SupabaseClient,
  organizationId: string,
  canal: Canal,
  requestId: string,
): PortasDaEtiqueta {
  const adapter = getAdapter((canal.provider ?? DEFAULT_CHANNEL_PROVIDER) as ChannelProvider);
  const sessionRef = resolveSessionRef(canal);
  const escopo = { organizationId, sessionRef };

  return {
    agora: () => new Date(),
    conversas: async () => {
      const { data, error } = await admin
        .from("conversations")
        .select(
          "id, status, bot_silenced_until, metadata, contacts!inner(wa_identity, wa_lid, phone_number, kind, source_metadata, ai_opt_out)",
        )
        .eq("organization_id", organizationId)
        .eq("channel_session_id", canal.id)
        .eq("is_group", false)
        .or(`bot_silenced_until.eq.infinity,metadata->${CHAVE_DA_ETIQUETA}.not.is.null`)
        .limit(500);
      if (error) throw new Error(error.message);
      return ((data ?? []) as unknown as Linha[])
        .map((l): ConversaNaEspera => ({
          id: l.id,
          chatId: enderecoDaEtiqueta(l.contacts),
          esperando: l.bot_silenced_until === "infinity" && ABERTAS.has(l.status) && l.contacts?.ai_opt_out !== true,
          marca: (l.metadata?.[CHAVE_DA_ETIQUETA] as MarcaDaEtiqueta | undefined) ?? null,
        }))
        .filter((c) => c.esperando || c.marca);
    },
    etiquetas: () => adapter.listLabels!(escopo),
    criarEtiqueta: (nome) => adapter.createLabel!({ ...escopo, name: nome, color: COR }),
    doChat: (chatId) => adapter.listChatLabels!({ ...escopo, chatId }),
    gravarNoChat: (chatId, labelIds) => adapter.setChatLabels!({ ...escopo, chatId, labelIds }),
    marcar: async (c, marca) => {
      const r = await patchDaConversa(admin, {
        organizationId,
        conversationId: c.id,
        ...(marca ? { gravar: { [CHAVE_DA_ETIQUETA]: marca } } : { remover: [CHAVE_DA_ETIQUETA] }),
      });
      if (!r.ok) throw new Error(r.motivo === "falha" ? r.mensagem : r.motivo);
    },
    devolver: async (conversationId) => {
      // Tirar a etiqueta é o gesto de uma pessoa, igual ao botão "Devolver ao automático".
      const r = await devolverAtendimentoAoAgente(
        { supabase: admin, organizationId, actor: ATOR, requestId },
        { conversationId, limparClassificacaoDaIa: true },
      );
      if (r.ok) return "devolvida";
      if (r.erro === "contato_sempre_humano" || r.erro === RECUSA_DO_ATENDIMENTO_AUTOMATIZADO) return "recusada";
      logger.warn("[etiqueta-de-espera] devolução falhou", { conversation_id: conversationId, erro: r.erro });
      return "falhou";
    },
    aoFalhar: (conversationId, erro) =>
      logger.warn("[etiqueta-de-espera] conversa ficou para a próxima rodada", {
        conversation_id: conversationId,
        erro: erro instanceof Error ? erro.message : String(erro),
      }),
  };
}

/** O mundo real da etiqueta de lead, no mesmo número. */
export function portasDoLead(admin: SupabaseClient, organizationId: string, canal: Canal, requestId: string): PortasDoLead {
  const { agora, etiquetas, doChat, gravarNoChat, aoFalhar } = portasDaEtiqueta(admin, organizationId, canal, requestId);
  return {
    agora,
    etiquetas,
    doChat,
    gravarNoChat,
    aoFalhar,
    agendadas: async () => {
      const { data, error } = await admin
        .from("conversations")
        .select("id, metadata, contacts!inner(wa_identity, wa_lid, phone_number, kind, source_metadata)")
        .eq("organization_id", organizationId)
        .eq("channel_session_id", canal.id)
        .eq("is_group", false)
        .not(`metadata->${CHAVE_DO_LEAD}`, "is", null)
        .limit(200);
      if (error) throw new Error(error.message);
      return ((data ?? []) as unknown as Linha[]).map((l): ConversaAgendada => ({
        id: l.id,
        chatId: enderecoDaEtiqueta(l.contacts),
        em: String((l.metadata?.[CHAVE_DO_LEAD] as { em?: unknown } | undefined)?.em ?? ""),
      }));
    },
    concluir: async (c) => {
      const r = await patchDaConversa(admin, { organizationId, conversationId: c.id, remover: [CHAVE_DO_LEAD] });
      if (!r.ok) throw new Error(r.motivo === "falha" ? r.mensagem : r.motivo);
    },
  };
}
