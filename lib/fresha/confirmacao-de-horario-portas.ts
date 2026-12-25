import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import { encaminharAgendamento, idDaOcorrencia } from "@/lib/agendamento-mensagem/envio";
import { idsDoContatoEGemeos } from "@/lib/channels/contato-por-telefone";
import { env } from "@/lib/env";
import { openSharedContactConversation } from "@/lib/messaging/open-shared-contact-conversation";

import { curtidaPositiva, type LinhaDaAgenda, type Pendencia, type Portas } from "./confirmacao-de-horario";
import { canaisDeAtendimento, type NumeroDeAtendimento } from "./numero-do-salao";
import { fetchFreshaJson } from "./sync-catalogo";

/** O mundo real da rotina de confirmação: banco, agenda da Fresha e WhatsApp. */
const ABERTAS = ["a_lembrar", "lembrada", "avisada", "cancelando"];
const COLUNAS =
  "id, dia, cliente, hora, status, motivo, contact_id, conversation_id, lembrete_em, aviso_em, prazo_em, ultimo_envio_em, mudou_em";

const api = (caminho: string) => `${(process.env.FRESHA_API_BASE_URL ?? "").trim().replace(/\/+$/, "")}${caminho}`;
const chave = () => (process.env.FRESHA_API_KEY ?? "").trim();
const hash = (cliente: string) => createHash("sha256").update(cliente).digest("hex");

/** O telefone não vai para o banco: a linha guarda o hash, e o número volta da agenda na hora do envio. */
export async function agendaDoDia(dia: string): Promise<LinhaDaAgenda[]> {
  const r = await fetchFreshaJson<LinhaDaAgenda[]>(api(`/a-confirmar?dia=${dia}`), chave());
  if (!r.ok) throw new Error(`a agenda da Fresha não respondeu (${r.status})`);
  return r.data.map((l) => ({
    ...l,
    cliente: l.cliente.startsWith("sem_telefone:") ? l.cliente : hash(l.cliente),
    contact_id: l.cliente.startsWith("contato:") ? l.cliente.slice("contato:".length) : null,
  }));
}

function lido<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

export function portasReais(admin: SupabaseClient, organizationId: string, numero: NumeroDeAtendimento): Portas {
  const tabela = () => admin.from("confirmacoes_de_horario");
  /** O número em que a Ravena atende: a resposta precisa cair na mesma conversa. */
  const canal = async () => (await canaisDeAtendimento(admin, organizationId)).find((c) => c.numero === numero) ?? null;

  return {
    numero,
    diaNaVespera: env.LEMBRETE_NA_VESPERA || null,
    agora: () => new Date(),
    esperar: (ms) => new Promise((r) => setTimeout(r, ms)),
    canalPronto: async () => (await canal())?.status === "WORKING",
    agendaDoDia,
    statusAgora: async (id) => {
      const r = await fetchFreshaJson<{ status?: string }>(api(`/agendamentos/${encodeURIComponent(id)}`), chave());
      // Sem o estado de agora não se manda nem se cancela: a rodada para e tenta de novo.
      if (!r.ok || !r.data.status) throw new Error(`a Fresha não disse o estado do agendamento (${r.ok ? "vazio" : r.status})`);
      return r.data.status;
    },
    diaPlanejado: async (dia) =>
      (lido(await tabela().select("id").eq("organization_id", organizationId).eq("numero", numero).eq("dia", dia).limit(1)) ?? []).length > 0,
    abertas: async () =>
      (lido(await tabela().select(COLUNAS).eq("organization_id", organizationId).eq("numero", numero).in("status", ABERTAS).limit(500)) ??
        []) as unknown as Pendencia[],
    criar: async (novas) => {
      lido(
        await tabela().upsert(
          novas.map((n) => ({ ...n, numero, organization_id: organizationId })),
          { onConflict: "organization_id,dia,cliente", ignoreDuplicates: true },
        ),
      );
    },
    ultimoEnvio: async () => {
      const [u] =
        lido(
          await tabela()
            .select("id, ultimo_envio_em")
            .eq("organization_id", organizationId)
            .eq("numero", numero)
            .not("ultimo_envio_em", "is", null)
            .order("ultimo_envio_em", { ascending: false })
            .limit(1),
        ) ?? [];
      return u ? { id: u.id as string, em: new Date(u.ultimo_envio_em as string) } : null;
    },
    mudar: async (linha, campos) => {
      const mudadas = lido(
        await tabela()
          .update({ ...campos, mudou_em: new Date().toISOString() })
          .eq("organization_id", organizationId)
          .eq("id", linha.id)
          .eq("status", linha.status)
          .select("id"),
      );
      return (mudadas ?? []).length === 1;
    },

    sinais: async (linha) => {
      const desde = linha.lembrete_em ?? linha.mudou_em;
      // Sem contato não há como saber se ela respondeu: vale como "não sei", nunca como silêncio.
      const contatos = linha.contact_id ? await idsDoContatoEGemeos(admin, organizationId, linha.contact_id) : [];
      const mensagens = () =>
        admin.from("messages").select("created_at").eq("organization_id", organizationId).gte("created_at", desde);
      const sessao = await canal();
      const [dela, daEquipe, ocultas, aviso] = await Promise.all([
        mensagens().in("contact_id", contatos).eq("direction", "inbound").order("created_at", { ascending: false }).limit(1),
        mensagens()
          .in("contact_id", contatos)
          .eq("direction", "outbound")
          .in("sent_via", ["user", "crm", "external_device"])
          .limit(1),
        admin
          .from("messages")
          .select("id, contacts!inner(phone_number)")
          .eq("organization_id", organizationId)
          .eq("direction", "inbound")
          .gte("created_at", desde)
          .is("contacts.phone_number", null)
          // Só neste número: é nele que ela responderia, e o outro tem as mensagens dele.
          .eq("channel_session_id", sessao?.id ?? "00000000-0000-0000-0000-000000000000")
          .limit(1),
        admin
          .from("messages")
          .select("ack, delivered_at")
          .eq("organization_id", organizationId)
          .eq("id", idDaOcorrencia(linha.id, linha.aviso_em && linha.aviso_em === linha.lembrete_em ? "lembrete" : "aviso"))
          .maybeSingle(),
      ]);
      const ultima = lido(dela)?.[0]?.created_at as string | undefined;
      const recibo = lido(aviso) as { ack: number | null; delivered_at: string | null } | null;
      const mudouOCanal = sessao?.last_status_change_at;
      return {
        respondeuEm: ultima ? new Date(ultima) : null,
        equipeFalou: (lido(daEquipe) ?? []).length > 0,
        semIdentificar: contatos.length === 0 || (lido(ocultas) ?? []).length > 0,
        avisoEntregue: Boolean(recibo?.delivered_at) || (recibo?.ack ?? 0) >= 2,
        canalEstavel:
          sessao?.status === "WORKING" &&
          !(mudouOCanal && linha.aviso_em && Date.parse(mudouOCanal) > Date.parse(linha.aviso_em)),
      };
    },

    enviar: async (linha, agenda, tipo, texto) => {
      try {
        const sessao = await canal();
        if (!sessao) return { ok: false, motivo: "whatsapp_desconectado" };
        const conhecido = linha.contact_id ?? agenda.contact_id;
        const conversa = await openSharedContactConversation(admin, organizationId, {
          channel_session_id: sessao.id,
          ...(conhecido ? { contact_id: conhecido } : { phone_number: agenda.telefone ?? "" }),
          ...(agenda.agendamentos[0]?.nome ? { name: agenda.agendamentos[0].nome } : {}),
        });
        lido(
          await tabela()
            .update({ contact_id: conversa.contact_id, conversation_id: conversa.conversation_id })
            .eq("organization_id", organizationId)
            .eq("id", linha.id),
        );
        const r = await encaminharAgendamento(admin, {
          id: idDaOcorrencia(linha.id, tipo),
          organization_id: organizationId,
          contact_id: conversa.contact_id,
          channel_session_id: sessao.id,
          created_by_user_id: null,
          body: texto,
        });
        if (r.desfecho === "encaminhada") return { ok: true };
        return { ok: false, motivo: r.desfecho === "falhou" ? r.motivo : r.desfecho };
      } catch (err) {
        return { ok: false, motivo: err instanceof Error ? err.message : "erro_no_envio" };
      }
    },

    curtidas: async (linhas) => {
      const daMensagem = new Map(
        linhas.flatMap((l) => (["lembrete", "aviso"] as const).map((t) => [idDaOcorrencia(l.id, t), l] as const)),
      );
      const reacoes =
        lido(
          await admin
            .from("messages")
            .select("id, metadata, reply_to_message_id")
            .eq("organization_id", organizationId)
            .eq("type", "reaction")
            .eq("direction", "inbound")
            .in("reply_to_message_id", [...daMensagem.keys()]),
        ) ?? [];
      const curtiram = new Set<string>();
      for (const r of reacoes) {
        const linha = daMensagem.get(r.reply_to_message_id as string);
        const emoji = (r.metadata as { reaction?: { emoji?: unknown } } | null)?.reaction?.emoji;
        if (!linha?.contact_id || !curtidaPositiva(emoji)) continue;
        // "Não vou conseguir" escrito DEPOIS da curtida vale mais que ela: quem cuida é a Ravena.
        const contatos = await idsDoContatoEGemeos(admin, organizationId, linha.contact_id);
        const [ultima] =
          lido(
            await admin
              .from("messages")
              .select("id")
              .eq("organization_id", organizationId)
              .in("contact_id", contatos)
              .eq("direction", "inbound")
              .order("created_at", { ascending: false })
              .limit(1),
          ) ?? [];
        if (ultima?.id === r.id) curtiram.add(linha.id);
      }
      return [...curtiram];
    },
    confirmar: async (id) => {
      const caminho = api(`/agendamentos/${encodeURIComponent(id)}`);
      await fetch(`${caminho}/status`, {
        method: "POST",
        headers: { "x-api-key": chave(), "content-type": "application/json" },
        body: JSON.stringify({ status: "confirmado" }),
        signal: AbortSignal.timeout(20_000),
      }).catch(() => null);
      const r = await fetchFreshaJson<{ status?: string }>(caminho, chave());
      return r.ok && r.data.status === "CONFIRMED";
    },
    cancelar: async (id) => {
      const caminho = api(`/agendamentos/${encodeURIComponent(id)}`);
      await fetch(`${caminho}/cancelar`, {
        method: "POST",
        headers: { "x-api-key": chave(), "content-type": "application/json" },
        // Quem avisa a cliente é a mensagem do WhatsApp; a Fresha não manda outra.
        body: JSON.stringify({ avisar_cliente: false }),
        signal: AbortSignal.timeout(20_000),
      }).catch(() => null);
      // A resposta pode se perder depois de a Fresha ter cancelado: quem decide é o estado final.
      const r = await fetchFreshaJson<{ status?: string }>(caminho, chave());
      return r.ok && r.data.status === "CANCELLED";
    },

    avisarEquipe: async (linha, titulo, corpo) => {
      const { data } = await tabela().select("conversation_id").eq("organization_id", organizationId).eq("id", linha.id).maybeSingle();
      const conversa = data?.conversation_id as string | null | undefined;
      lido(
        await admin.from("agent_inbox_items").insert({
          organization_id: organizationId,
          kind: "other",
          severity: linha.status === "avisada" || linha.status === "lembrada" ? "warn" : "info",
          title: titulo,
          body: corpo,
          ...(conversa ? { ref_kind: "conversation", ref_id: conversa } : {}),
        }),
      );
    },
  };
}
