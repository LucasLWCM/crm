import type { SupabaseClient } from "@supabase/supabase-js";

import { encaminharAgendamento, idDaOcorrencia } from "@/lib/agendamento-mensagem/envio";
import { idsDoContatoEGemeos } from "@/lib/channels/contato-por-telefone";
import { logger } from "@/lib/logger";
import { openSharedContactConversation } from "@/lib/messaging/open-shared-contact-conversation";

import { curtidaPositiva } from "./confirmacao-de-horario";
import { canaisDeAtendimento, type NumeroDeAtendimento } from "./numero-do-salao";
import type { LinhaDoOrcamento, PortasDoOrcamento, TesteDeMechas } from "./orcamento-de-mechas";
import { fetchFreshaJson } from "./sync-catalogo";

/** O mundo real da cobrança de orçamentos: agenda da Fresha, banco e WhatsApp. */
const COLUNAS = "id, cliente_id, dia, status, orcamento, rodada, visto_ate, perguntas";

/** A última rodada em que a agenda foi lida. Reiniciar o app só faz ler de novo: a linha é única por cliente e dia. */
let ultimaColheita = "";

function lido<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

export function portasDoOrcamento(admin: SupabaseClient, organizationId: string, telefoneDaEquipe: string): PortasDoOrcamento {
  const tabela = () => admin.from("orcamentos_de_mechas");
  const canal = async (numero: NumeroDeAtendimento) =>
    (await canaisDeAtendimento(admin, organizationId)).find((c) => c.numero === numero && c.status === "WORKING");

  const enviar = async (id: string, numero: NumeroDeAtendimento, telefone: string, nome: string | null, texto: string) => {
    const falhou = (motivo: string) => {
      logger.warn("[orcamento-de-mechas] mensagem não saiu", { mensagem: id, motivo });
      return { ok: false, motivo } as const;
    };
    try {
      const sessao = await canal(numero);
      if (!sessao) return falhou("whatsapp_desconectado");
      const conversa = await openSharedContactConversation(admin, organizationId, {
        channel_session_id: sessao.id,
        phone_number: telefone,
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

  const portas: PortasDoOrcamento = {
    agora: () => new Date(),
    canalPronto: async (numero) => Boolean(await canal(numero)),
    testes: async (desde) => {
      const base = (process.env.FRESHA_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
      const r = await fetchFreshaJson<TesteDeMechas[]>(`${base}/testes-de-mechas?desde=${desde}`, (process.env.FRESHA_API_KEY ?? "").trim());
      if (!r.ok) throw new Error(`a agenda da Fresha não respondeu (${r.status})`);
      return r.data;
    },
    jaColheu: (rodada) => ultimaColheita === rodada,
    colheu: (rodada) => void (ultimaColheita = rodada),
    abertas: async () =>
      (lido(
        await tabela()
          .select(COLUNAS)
          .eq("organization_id", organizationId)
          .in("status", ["pendente", "a_confirmar", "enviando"])
          .order("dia")
          .order("created_at")
          .limit(200),
      ) ?? []) as unknown as LinhaDoOrcamento[],
    criar: async (novas) => {
      lido(
        await tabela().upsert(
          novas.map((n) => ({ ...n, organization_id: organizationId })),
          { onConflict: "organization_id,dia,cliente_id", ignoreDuplicates: true },
        ),
      );
    },
    gravar: async (linha, campos) => {
      const mudadas = lido(
        await tabela()
          .update({ ...campos, mudou_em: new Date().toISOString() })
          .eq("organization_id", organizationId)
          .eq("id", linha.id)
          .eq("status", linha.status)
          .select("id"),
      );
      // Outra rodada mudou a linha: parar aqui é o que impede dois orçamentos para a mesma cliente.
      if (mudadas?.length !== 1) throw new Error("a linha do orçamento mudou durante a rodada");
      Object.assign(linha, campos);
    },
    mensagens: async (depoisDe) => {
      const sessao = await canal("shirley");
      if (!sessao) return [];
      const { contact_id } = await openSharedContactConversation(admin, organizationId, {
        channel_session_id: sessao.id,
        phone_number: telefoneDaEquipe,
      });
      const linhas = lido(
        await admin
          .from("messages")
          .select("id, type, body, media_derived_text, media_derived_status, metadata, reply_to_message_id, created_at")
          .eq("organization_id", organizationId)
          .in("contact_id", await idsDoContatoEGemeos(admin, organizationId, contact_id))
          .eq("direction", "inbound")
          .gt("created_at", depoisDe)
          .order("created_at")
          .limit(50),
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
    },
    idPara: (linha, chave) => idDaOcorrencia(linha.id, chave),
    falarComEquipe: async (id, texto) => (await enviar(id, "shirley", telefoneDaEquipe, null, texto)).ok,
    falarComCliente: async (linha, teste, texto) => {
      const r = await enviar(idDaOcorrencia(linha.id, "orcamento"), teste.numero, teste.telefone ?? "", teste.nome || null, texto);
      if (!r.ok) return r;
      lido(
        await tabela()
          .update({ contact_id: r.conversa.contact_id, conversation_id: r.conversa.conversation_id })
          .eq("organization_id", organizationId)
          .eq("id", linha.id),
      );
      return { ok: true };
    },
    avisarCentral: async (titulo, corpo) => {
      lido(
        await admin
          .from("agent_inbox_items")
          .insert({ organization_id: organizationId, kind: "other", severity: "warn", title: titulo, body: corpo }),
      );
    },
  };
  return portas;
}
