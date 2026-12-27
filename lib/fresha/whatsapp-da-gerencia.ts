import type { SupabaseClient } from "@supabase/supabase-js";

import { encaminharAgendamento } from "@/lib/agendamento-mensagem/envio";
import { encontrarContatoPorTelefone, idsDoContatoEGemeos } from "@/lib/channels/contato-por-telefone";
import { logger } from "@/lib/logger";
import { openSharedContactConversation } from "@/lib/messaging/open-shared-contact-conversation";

import { MARCA_DO_AVISO } from "./avisos-da-gerencia";
import { curtidaPositiva } from "./confirmacao-de-horario";
import { canaisDeAtendimento, type NumeroDeAtendimento } from "./numero-do-salao";
import type { MensagemDaEquipe } from "./orcamento-de-mechas";

export function lido<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

/** O WhatsApp entre as rotinas e o número de gerência: enviar, e ler o que ele respondeu. */
export function whatsappDaGerencia(admin: SupabaseClient, organizationId: string, telefone: string) {
  const canal = async (numero: NumeroDeAtendimento) =>
    (await canaisDeAtendimento(admin, organizationId)).find((c) => c.numero === numero && c.status === "WORKING");

  const enviar = async (id: string, numero: NumeroDeAtendimento, para: string, nome: string | null, texto: string) => {
    const falhou = (motivo: string) => {
      logger.warn("[gerencia] mensagem não saiu", { mensagem: id, motivo });
      return { ok: false, motivo } as const;
    };
    try {
      const sessao = await canal(numero);
      if (!sessao) return falhou("whatsapp_desconectado");
      const conversa = await openSharedContactConversation(admin, organizationId, {
        channel_session_id: sessao.id,
        phone_number: para,
        ...(nome ? { name: nome } : {}),
      });
      const r = await encaminharAgendamento(admin, {
        id,
        organization_id: organizationId,
        contact_id: conversa.contact_id,
        channel_session_id: sessao.id,
        created_by_user_id: null,
        body: texto,
      });
      return r.desfecho === "encaminhada" ? ({ ok: true, conversa } as const) : falhou(r.desfecho === "falhou" ? r.motivo : r.desfecho);
    } catch (err) {
      return falhou(err instanceof Error ? err.message : "erro_no_envio");
    }
  };

  const mensagens = async (depoisDe: string, limite = 50): Promise<MensagemDaEquipe[]> => {
    const contato = await encontrarContatoPorTelefone(admin as never, organizationId, telefone);
    if (!contato) return [];
    const linhas = lido(
      await admin
        .from("messages")
        .select("id, type, body, media_derived_text, media_derived_status, metadata, reply_to_message_id, created_at")
        .eq("organization_id", organizationId)
        .in("contact_id", await idsDoContatoEGemeos(admin, organizationId, contato.id))
        .eq("direction", "inbound")
        .gt("created_at", depoisDe)
        .order("created_at")
        .limit(limite),
    );
    return (linhas ?? []).flatMap((m) => {
      const reacao = m.type === "reaction";
      const emoji = (m.metadata as { reaction?: { emoji?: unknown } } | null)?.reaction?.emoji;
      // Reação que não é curtida ("😂") não responde nada.
      if (reacao && !curtidaPositiva(emoji)) return [];
      const texto = m.type === "audio" ? (m.media_derived_text as string | null) : (m.body as string | null);
      return [
        {
          id: m.id as string,
          texto: reacao ? null : texto,
          em: m.created_at as string,
          citada: m.reply_to_message_id as string | null,
          curtida: reacao,
          transcrevendo: m.type === "audio" && !texto && m.media_derived_status !== "failed",
        },
      ];
    });
  };

  /** Saiu algum aviso entre essa mensagem nossa e esse instante? Então um "ok" solto pode ser sobre ele. */
  const avisoDepoisDe = async (mensagemId: string | undefined, ate: string): Promise<boolean> => {
    if (!mensagemId) return false;
    const nossa = lido(
      await admin.from("messages").select("created_at, conversation_id").eq("organization_id", organizationId).eq("id", mensagemId).maybeSingle(),
    );
    if (!nossa) return false;
    const avisos = lido(
      await admin
        .from("messages")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("conversation_id", nossa.conversation_id as string)
        .eq("direction", "outbound")
        .like("body", `${MARCA_DO_AVISO}%`)
        .gt("created_at", nossa.created_at as string)
        .lt("created_at", ate)
        .limit(1),
    );
    return (avisos ?? []).length > 0;
  };

  return { canal, enviar, mensagens, avisoDepoisDe };
}
