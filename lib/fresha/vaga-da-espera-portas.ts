import type { SupabaseClient } from "@supabase/supabase-js";

import { encaminharAgendamento, idDaOcorrencia } from "@/lib/agendamento-mensagem/envio";
import { encontrarContatoPorTelefone, idsDoContatoEGemeos } from "@/lib/channels/contato-por-telefone";
import { openSharedContactConversation } from "@/lib/messaging/open-shared-contact-conversation";
import { logger } from "@/lib/logger";

import { canaisDeAtendimento, type NumeroDeAtendimento } from "./numero-do-salao";
import { fetchFreshaJson } from "./sync-catalogo";
import type { EsperaNaAgenda, LinhaDaEspera, PortasDaVaga } from "./vaga-da-espera";

/** O mundo real do aviso de vaga: lista de espera e agenda da Fresha, banco e WhatsApp. */
const COLUNAS = "id, espera_id, status, livres, abertas, dias_oferecidos, oferta, oferecida_em, contact_id";
type Linha = LinhaDaEspera & { contact_id?: string | null };

function lido<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

export function portasDaVaga(admin: SupabaseClient, organizationId: string): PortasDaVaga {
  const tabela = () => admin.from("vagas_da_espera");
  // Quem aceita a vaga é atendida pela Ravena: com ela desligada, a oferta ficaria sem resposta.
  const canal = async (numero: NumeroDeAtendimento) =>
    (await canaisDeAtendimento(admin, organizationId)).find((c) => c.numero === numero && c.status === "WORKING" && !c.iaDesligada);

  return {
    agora: () => new Date(),
    esperas: async () => {
      const base = (process.env.FRESHA_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
      const r = await fetchFreshaJson<EsperaNaAgenda[]>(`${base}/vagas-da-espera`, (process.env.FRESHA_API_KEY ?? "").trim());
      if (!r.ok) throw new Error(`a lista de espera da Fresha não respondeu (${r.status})`);
      return r.data;
    },
    linhas: async () =>
      (lido(await tabela().select(COLUNAS).eq("organization_id", organizationId).neq("status", "encerrada").limit(1000)) ??
        []) as unknown as Linha[],
    criar: async (novas) => {
      lido(
        await tabela().upsert(
          novas.map((n) => ({ ...n, organization_id: organizationId, mudou_em: new Date().toISOString() })),
          { onConflict: "organization_id,espera_id" },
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
      // Outra rodada mudou a linha: parar aqui é o que impede duas ofertas da mesma vaga.
      if (mudadas?.length !== 1) throw new Error("a linha da espera mudou durante a rodada");
      Object.assign(linha, campos);
    },
    respondeu: async (linha) => {
      const contato = (linha as Linha).contact_id;
      if (!contato) return false;
      const contatos = await idsDoContatoEGemeos(admin, organizationId, contato);
      const dela = lido(
        await admin
          .from("messages")
          .select("id")
          .eq("organization_id", organizationId)
          .in("contact_id", contatos)
          .eq("direction", "inbound")
          .gte("created_at", linha.oferecida_em!)
          .limit(1),
      );
      return (dela ?? []).length > 0;
    },
    podeFalar: async (espera) => {
      const sessao = await canal(espera.numero);
      if (!sessao) return false;
      const contato = await encontrarContatoPorTelefone(admin as never, organizationId, espera.telefone ?? "");
      if (!contato) return true;
      const ids = await idsDoContatoEGemeos(admin, organizationId, contato.id);
      const [contatos, caladas] = await Promise.all([
        admin
          .from("contacts")
          .select("id")
          .eq("organization_id", organizationId)
          .in("id", ids)
          .or("force_human.eq.true,ai_opt_out.eq.true,is_blocked.eq.true")
          .limit(1),
        admin
          .from("conversations")
          .select("id")
          .eq("organization_id", organizationId)
          .eq("channel_session_id", sessao.id)
          .in("contact_id", ids)
          .gt("bot_silenced_until", new Date().toISOString())
          .limit(1),
      ]);
      return (lido(contatos) ?? []).length === 0 && (lido(caladas) ?? []).length === 0;
    },
    enviar: async (linha, espera, _vaga, texto) => {
      const falhou = (motivo: string) => {
        logger.warn("[vaga-da-espera] oferta não saiu", { linha: linha.id, motivo });
        return { ok: false, motivo } as const;
      };
      try {
        const sessao = await canal(espera.numero);
        if (!sessao) return falhou("whatsapp_desconectado");
        const conversa = await openSharedContactConversation(admin, organizationId, {
          channel_session_id: sessao.id,
          phone_number: espera.telefone ?? "",
          ...(espera.nome ? { name: espera.nome } : {}),
        });
        lido(
          await tabela()
            .update({ contact_id: conversa.contact_id, conversation_id: conversa.conversation_id })
            .eq("organization_id", organizationId)
            .eq("id", linha.id),
        );
        const r = await encaminharAgendamento(admin, {
          id: idDaOcorrencia(linha.id, linha.oferta!),
          organization_id: organizationId,
          contact_id: conversa.contact_id,
          channel_session_id: sessao.id,
          created_by_user_id: null,
          body: texto,
        });
        return r.desfecho === "encaminhada" ? { ok: true } : falhou(r.desfecho === "falhou" ? r.motivo : r.desfecho);
      } catch (err) {
        return falhou(err instanceof Error ? err.message : "erro_no_envio");
      }
    },
  };
}
