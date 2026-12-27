import type { SupabaseClient } from "@supabase/supabase-js";

import { idDaOcorrencia } from "@/lib/agendamento-mensagem/envio";
import { encontrarContatoPorTelefone, idsDoContatoEGemeos } from "@/lib/channels/contato-por-telefone";
import { SENT_VIA_DA_EQUIPE, TIPOS_QUE_NAO_SAO_FALA_FILTRO } from "@/lib/escalacao/devolucao-ao-rodizio";
import { encurtar, motivoCurto } from "@/lib/escalacao/motivo-curto";
import type { MotivoDaPassagem } from "@/lib/escalacao/passagem";

import type { AvisoPendente, PortasDosAvisos } from "./avisos-da-gerencia";
import { REF_DA_FALHA_DA_CONFIRMACAO, TITULO_DE_CONFIRMAR } from "./confirmacao-de-horario";
import { numeroDoCanal } from "./numero-do-salao";
import { lido, whatsappDaGerencia } from "./whatsapp-da-gerencia";

const CONVERSA = "id, contact_id, bot_silenced_until, contacts!inner(display_name, name, phone_number), channel_sessions(metadata)";
interface Conversa {
  id: string;
  contact_id: string;
  bot_silenced_until: string | null;
  contacts: { display_name: string | null; name: string | null; phone_number: string | null };
  channel_sessions: { metadata: unknown } | null;
}

/** O mundo real dos avisos: as passagens para a equipe, os avisos da Central e o WhatsApp da gerência. */
export function portasDosAvisos(admin: SupabaseClient, organizationId: string, telefone: string): PortasDosAvisos {
  const zap = whatsappDaGerencia(admin, organizationId, telefone);
  const id = (origem: string) => idDaOcorrencia(origem, "aviso-da-gerencia");

  /** Alguém da equipe já falou com ela depois que a conversa foi passada. */
  const jaAtendida = async (conversa: string, desde: string) =>
    (
      lido(
        await admin
          .from("messages")
          .select("id")
          .eq("organization_id", organizationId)
          .eq("conversation_id", conversa)
          .eq("direction", "outbound")
          .in("sent_via", [...SENT_VIA_DA_EQUIPE])
          .not("type", "in", TIPOS_QUE_NAO_SAO_FALA_FILTRO)
          .gt("created_at", desde)
          .limit(1),
      ) ?? []
    ).length > 0;

  return {
    agora: () => new Date(),
    canalPronto: async () => Boolean(await zap.canal("shirley")),
    enviar: async (mensagem, texto) => (await zap.enviar(mensagem, "shirley", telefone, null, texto)).ok,
    pendentes: async (desde) => {
      const [passagens, problemas] = await Promise.all([
        admin
          .from("passagens_de_atendimento")
          .select("id, conversation_id, content, title, motivo_codigo, criado_em")
          .eq("organization_id", organizationId)
          .gte("criado_em", desde)
          .order("criado_em", { ascending: false })
          .limit(200),
        admin
          .from("agent_inbox_items")
          .select("id, title, body, ref_kind, ref_id, created_at")
          .eq("organization_id", organizationId)
          .eq("kind", "other")
          .eq("status", "open")
          .in("severity", ["warn", "critical"])
          .or(`ref_kind.eq.${REF_DA_FALHA_DA_CONFIRMACAO},title.like.${TITULO_DE_CONFIRMAR}*`)
          .gte("created_at", desde)
          .order("created_at")
          .limit(50),
      ]);
      // Só a última passagem de cada conversa conta.
      const ultimas = [...new Map((lido(passagens) ?? []).toReversed().map((x) => [x.conversation_id as string, x])).values()];
      const itens = lido(problemas) ?? [];
      const ids = [...ultimas, ...itens].map((x) => id(x.id as string));
      if (ids.length === 0) return [];
      const enviados = new Set(
        (lido(await admin.from("messages").select("id").eq("organization_id", organizationId).in("id", ids)) ?? []).map((m) => m.id as string),
      );
      const novas = ultimas.filter((x) => !enviados.has(id(x.id as string)));
      const novos = itens.filter((x) => !enviados.has(id(x.id as string)));
      if (novas.length + novos.length === 0) return [];

      const refs = [...novas.map((x) => x.conversation_id), ...novos.filter((x) => x.ref_kind === "conversation").map((x) => x.ref_id)];
      const conversas = new Map(
        refs.length === 0
          ? []
          : ((lido(await admin.from("conversations").select(CONVERSA).eq("organization_id", organizationId).in("id", refs)) ?? []) as unknown as Conversa[]).map(
              (c) => [c.id, c] as const,
            ),
      );
      const gerencia = await encontrarContatoPorTelefone(admin as never, organizationId, telefone);
      const daGerencia = new Set(gerencia ? await idsDoContatoEGemeos(admin, organizationId, gerencia.id) : []);
      const quem = (c: Conversa | undefined) => ({
        nome: c?.contacts.display_name ?? c?.contacts.name ?? null,
        telefone: c?.contacts.phone_number ?? null,
        numero: c ? numeroDoCanal(c.channel_sessions?.metadata) : null,
      });

      const saida: (AvisoPendente & { em: string })[] = [];
      for (const x of novas) {
        const c = conversas.get(x.conversation_id as string);
        if (!c || c.bot_silenced_until !== "infinity" || daGerencia.has(c.contact_id)) continue;
        if (await jaAtendida(c.id, x.criado_em as string)) continue;
        const porque = motivoCurto(x as { content: string | null; title: string | null; motivo_codigo: MotivoDaPassagem });
        saida.push({ id: id(x.id as string), problema: null, ...quem(c), porque, em: x.criado_em as string });
      }
      for (const x of novos) {
        const c = conversas.get(x.ref_id as string);
        saida.push({ id: id(x.id as string), problema: x.title as string, ...quem(c), porque: encurtar(x.body as string) ?? "", em: x.created_at as string });
      }
      return saida.sort((a, b) => a.em.localeCompare(b.em));
    },
  };
}
