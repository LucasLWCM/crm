import type { SupabaseClient } from "@supabase/supabase-js";

import { encaminharAgendamento, idDaOcorrencia } from "@/lib/agendamento-mensagem/envio";
import { encontrarContatoPorTelefone, idsDoContatoEGemeos } from "@/lib/channels/contato-por-telefone";
import { ehContatoInterno, lerTagsInternas } from "@/lib/contacts/tags-internas";
import { PRAZO_DO_SILENCIO_MS } from "@/lib/escalacao/atendimento-manual";
import { SENT_VIA_DA_EQUIPE, TIPOS_QUE_NAO_SAO_FALA_FILTRO } from "@/lib/escalacao/devolucao-ao-rodizio";
import { agendarRetomadaAoDevolver, createSupabaseRetomadaAoDevolverDb } from "@/lib/escalacao/retomada-ao-devolver";
import { registrarPassagem } from "@/lib/escalacao/passagem";
import { idDaPausa } from "@/lib/escalacao/retomada-da-pausa";
import { logger } from "@/lib/logger";
import { openSharedContactConversation } from "@/lib/messaging/open-shared-contact-conversation";

import { escreverAgradecimento, lerOpiniao } from "./leitura-da-opiniao";
import { canaisDeAtendimento, type NumeroDeAtendimento } from "./numero-do-salao";
import type { Atendida, LinhaDaPesquisa, PortasDaPesquisa } from "./pesquisa-de-satisfacao";
import { fetchFreshaJson } from "./sync-catalogo";

/** O mundo real da pesquisa de satisfação: agenda da Fresha, banco, IA e WhatsApp. */
const COLUNAS =
  "id, dia, cliente_id, numero, nome, profissionais, status, motivo, enviada_em, visto_ate, google_em, contact_id, conversation_id, silencio_ate";
/** Conversa com mensagem mais nova que isto está em andamento: a pesquisa espera. */
const CONVERSA_EM_ANDAMENTO_MS = 60 * 60_000;
/** O eco da nossa própria mensagem passa um instante como se fosse da equipe. */
const TEMPO_DO_ECO_MS = 60_000;

type Linha = LinhaDaPesquisa & { contact_id: string | null; conversation_id: string | null; silencio_ate: string | null };

/** O último dia planejado. Reiniciar o app só faz ler de novo: a linha é única por cliente e dia. */
let ultimoPlano = "";

function lido<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

export function portasDaPesquisa(admin: SupabaseClient, organizationId: string): PortasDaPesquisa {
  const tabela = () => admin.from("pesquisas_de_satisfacao");
  const canal = async (numero: NumeroDeAtendimento) =>
    (await canaisDeAtendimento(admin, organizationId)).find((c) => c.numero === numero);
  /** Só mexe no silêncio que a própria pesquisa pôs: o de uma pessoa vale mais. */
  const trocarSilencio = async (linha: Linha, campos: Record<string, unknown>) => {
    if (!linha.conversation_id || !linha.silencio_ate) return false;
    const mudou = lido(
      await admin
        .from("conversations")
        .update(campos)
        .eq("organization_id", organizationId)
        .eq("id", linha.conversation_id)
        .eq("bot_silenced_until", linha.silencio_ate)
        .select("id"),
    );
    return (mudou ?? []).length === 1;
  };

  return {
    agora: () => new Date(),
    canalPronto: async (numero) => (await canal(numero))?.status === "WORKING",
    atendidas: async (dia) => {
      const base = (process.env.FRESHA_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
      const r = await fetchFreshaJson<Atendida[]>(`${base}/atendidas?dia=${dia}`, (process.env.FRESHA_API_KEY ?? "").trim());
      if (!r.ok) throw new Error(`a agenda da Fresha não respondeu (${r.status})`);
      return r.data;
    },
    jaPlanejou: (dia) => ultimoPlano === dia,
    planejou: (dia) => void (ultimoPlano = dia),
    linhas: async () =>
      (lido(
        await tabela()
          .select(COLUNAS)
          .eq("organization_id", organizationId)
          .in("status", ["a_enviar", "enviada"])
          .order("created_at")
          .limit(500),
      ) ?? []) as unknown as Linha[],
    criar: async (novas) => {
      lido(
        await tabela().upsert(
          novas.map((n) => ({ ...n, organization_id: organizationId })),
          { onConflict: "organization_id,dia,cliente_id", ignoreDuplicates: true },
        ),
      );
    },
    gravar: async (linha, campos) => {
      // Encerrada, a linha não guarda o nome: quem o tem é o cadastro do contato.
      const encerrou = campos.status !== undefined && campos.status !== "enviada";
      const mudadas = lido(
        await tabela()
          .update({ ...campos, ...(encerrou ? { nome: "" } : {}), mudou_em: new Date().toISOString() })
          .eq("organization_id", organizationId)
          .eq("id", linha.id)
          .eq("status", linha.status)
          .select("id"),
      );
      // Outra rodada mudou a linha: parar aqui é o que impede duas mensagens para a mesma cliente.
      if (mudadas?.length !== 1) throw new Error("a linha da pesquisa mudou durante a rodada");
      Object.assign(linha, campos);
    },
    ultimoEnvio: async (numero) => {
      const [u] =
        lido(
          await tabela()
            .select("enviada_em")
            .eq("organization_id", organizationId)
            .eq("numero", numero)
            .not("enviada_em", "is", null)
            .order("enviada_em", { ascending: false })
            .limit(1),
        ) ?? [];
      return u ? new Date(u.enviada_em as string) : null;
    },

    situacao: async (cliente) => {
      const sessao = await canal(cliente.numero);
      if (!sessao) return "adiar";
      const contato =
        cliente.contact_id ?? (await encontrarContatoPorTelefone(admin as never, organizationId, cliente.telefone ?? ""))?.id;
      if (!contato) return "pode";
      const ids = await idsDoContatoEGemeos(admin, organizationId, contato);
      const [contatos, conversas, recentes, confirmando, comVaga, internas] = await Promise.all([
        admin.from("contacts").select("tags, force_human, ai_opt_out, is_blocked").eq("organization_id", organizationId).in("id", ids),
        admin
          .from("conversations")
          .select("bot_silenced_until, assigned_to_user_id")
          .eq("organization_id", organizationId)
          .eq("channel_session_id", sessao.id)
          .in("contact_id", ids)
          .not("status", "in", "(closed,resolved,archived)"),
        admin
          .from("messages")
          .select("id")
          .eq("organization_id", organizationId)
          .in("contact_id", ids)
          .gte("created_at", new Date(Date.now() - CONVERSA_EM_ANDAMENTO_MS).toISOString())
          .limit(1),
        // Um "sim" ao lembrete não pode ser lido como opinião, nem o contrário.
        admin
          .from("confirmacoes_de_horario")
          .select("id")
          .eq("organization_id", organizationId)
          .in("contact_id", ids)
          .in("status", ["lembrada", "avisada", "cancelando"])
          .limit(1),
        admin
          .from("vagas_da_espera")
          .select("id")
          .eq("organization_id", organizationId)
          .in("contact_id", ids)
          .eq("status", "oferecida")
          .limit(1),
        lerTagsInternas(admin, organizationId),
      ]);
      for (const c of lido(contatos) ?? []) {
        if (c.force_human || c.ai_opt_out || c.is_blocked) return { pular: "contato_fora_do_automatico" };
        if (ehContatoInterno(c.tags as string[] | null, internas)) return { pular: "contato_da_equipe" };
      }
      for (const c of lido(conversas) ?? []) {
        if (c.assigned_to_user_id || c.bot_silenced_until === "infinity") return { pular: "com_a_equipe" };
        if (c.bot_silenced_until && Date.parse(c.bot_silenced_until as string) > Date.now()) return "adiar";
      }
      const ocupada = [recentes, confirmando, comVaga].some((r) => (lido(r as never) as unknown[] | null)?.length);
      return ocupada ? "adiar" : "pode";
    },

    enviar: async (l, chave, texto, cliente) => {
      const linha = l as Linha;
      const falhou = (motivo: string) => {
        logger.warn("[pesquisa-de-satisfacao] mensagem não saiu", { linha: linha.id, chave, motivo });
        return { ok: false, motivo } as const;
      };
      try {
        const sessao = await canal(linha.numero);
        if (sessao?.status !== "WORKING") return falhou("whatsapp_desconectado");
        const conhecido = linha.contact_id ?? cliente?.contact_id;
        const conversa = await openSharedContactConversation(admin, organizationId, {
          channel_session_id: sessao.id,
          ...(conhecido ? { contact_id: conhecido } : { phone_number: cliente?.telefone ?? "" }),
          ...(cliente?.nome ? { name: cliente.nome } : {}),
        });
        const onde = { contact_id: conversa.contact_id, conversation_id: conversa.conversation_id };
        lido(await tabela().update(onde).eq("organization_id", organizationId).eq("id", linha.id));
        Object.assign(linha, onde);
        const r = await encaminharAgendamento(admin, {
          id: idDaOcorrencia(linha.id, chave),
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

    silenciar: async (l, ate) => {
      const linha = l as Linha;
      const agora = new Date().toISOString();
      const silencio_ate = ate.toISOString();
      lido(await tabela().update({ silencio_ate }).eq("organization_id", organizationId).eq("id", linha.id));
      linha.silencio_ate = silencio_ate;
      lido(
        await admin
          .from("conversations")
          .update({ bot_silenced_until: silencio_ate })
          .eq("organization_id", organizationId)
          .eq("id", linha.conversation_id!)
          .or(`bot_silenced_until.is.null,bot_silenced_until.lte.${agora}`),
      );
    },

    respostas: async (l) => {
      const linha = l as Linha;
      const sessao = await canal(linha.numero);
      if (!linha.contact_id || !linha.enviada_em || !sessao) return { falas: [], equipeEm: null, outroAviso: false };
      const contatos = await idsDoContatoEGemeos(admin, organizationId, linha.contact_id);
      const mensagens = lido(
        await admin
          .from("messages")
          .select("id, direction, sent_via, type, body, media_derived_text, media_derived_status, created_at")
          .eq("organization_id", organizationId)
          .eq("channel_session_id", sessao.id)
          .in("contact_id", contatos)
          .not("type", "in", TIPOS_QUE_NAO_SAO_FALA_FILTRO)
          .gt("created_at", linha.enviada_em)
          .order("created_at")
          .limit(100),
      ) ?? [];
      const daEquipe = mensagens.filter(
        (m) =>
          m.direction === "outbound" &&
          (SENT_VIA_DA_EQUIPE as readonly string[]).includes(m.sent_via as string) &&
          Date.now() - Date.parse(m.created_at as string) > TEMPO_DO_ECO_MS,
      );
      return {
        equipeEm: daEquipe.length > 0 ? new Date(daEquipe.at(-1)!.created_at as string) : null,
        outroAviso: mensagens.some(
          (m) =>
            m.direction === "outbound" &&
            m.id !== idDaOcorrencia(linha.id, "abertura") &&
            !(SENT_VIA_DA_EQUIPE as readonly string[]).includes(m.sent_via as string),
        ),
        falas: mensagens
          .filter((m) => m.direction === "inbound")
          .map((m) => {
            const texto = (m.type === "audio" ? m.media_derived_text : m.body) as string | null;
            return {
              texto,
              em: m.created_at as string,
              transcrevendo: m.type === "audio" && !texto && m.media_derived_status !== "failed",
            };
          }),
      };
    },

    ler: (l, textos) => lerOpiniao(organizationId, (l as Linha).conversation_id, textos),

    escrever: (l, textos) => escreverAgradecimento(organizationId, (l as Linha).conversation_id, l, textos),

    jaPediuGoogle: async (l) => {
      const linha = l as Linha;
      const contatos = linha.contact_id ? await idsDoContatoEGemeos(admin, organizationId, linha.contact_id) : [];
      const antes = () =>
        tabela().select("id").eq("organization_id", organizationId).not("google_em", "is", null).neq("id", linha.id).limit(1);
      const [porCadastro, porContato, porMensagem] = await Promise.all([
        antes().eq("cliente_id", linha.cliente_id),
        antes().in("contact_id", contatos),
        // A Ravena e a equipe também pedem, fora da pesquisa.
        admin
          .from("messages")
          .select("id")
          .eq("organization_id", organizationId)
          .in("contact_id", contatos)
          .eq("direction", "outbound")
          .neq("status", "failed")
          .ilike("body", "%g.page/r/%")
          .limit(1),
      ]);
      return [porCadastro, porContato, porMensagem].some((r) => (lido(r) ?? []).length > 0);
    },

    soltar: async (l, como) => {
      const linha = l as Linha;
      // A equipe respondeu com a conversa já em silêncio: a pausa dela, de 1 hora, começa a contar daqui.
      const ate = como === "equipe" ? new Date(Date.now() + PRAZO_DO_SILENCIO_MS).toISOString() : null;
      if (!(await trocarSilencio(linha, { bot_silenced_until: ate })) || como !== "respondendo") return;
      const r = await agendarRetomadaAoDevolver(createSupabaseRetomadaAoDevolverDb(admin), {
        organizationId,
        conversationId: linha.conversation_id!,
        eventId: idDaPausa(linha.conversation_id!, linha.silencio_ate!),
        pausaVencida: true,
      });
      logger.info("[pesquisa-de-satisfacao] conversa devolvida à assistente", {
        conversation_id: linha.conversation_id,
        desfecho: r.kind === "pulado" ? r.motivo : r.kind,
      });
    },

    passarParaEquipe: async (l, titulo, corpo, porque) => {
      const linha = l as Linha;
      const agora = new Date().toISOString();
      // O mesmo estado de toda passagem: é ele que põe a etiqueta "Atendente" no WhatsApp.
      // Sem condição: reclamação vale mais que qualquer pausa mais curta que já esteja lá.
      const passagem = {
        status: "pending",
        status_changed_at: agora,
        bot_silenced_until: "infinity",
        last_handoff_at: agora,
        last_handoff_reason: "low_sentiment",
        active_ai_agent_id: null,
        active_intent: null,
        active_agent_set_at: null,
        active_agent_transfer_at: null,
      };
      if (linha.conversation_id) {
        lido(await admin.from("conversations").update(passagem).eq("organization_id", organizationId).eq("id", linha.conversation_id));
        // É desta linha que saem o cartão da conversa e o aviso à gerência.
        const r = await registrarPassagem(admin as never, {
          organizationId,
          contactId: linha.contact_id!,
          conversationId: linha.conversation_id,
          motor: "crm",
          origem: "sentimento",
          motivoCodigo: "low_sentiment",
          briefing: { body: corpo, title: null, notes: null, content: porque, tentativas: [] },
          aviso: { avisado: true },
        });
        if (!r.gravada) logger.warn("[pesquisa-de-satisfacao] passagem não registrada", { linha: linha.id, erro: r.erro });
      }
      lido(
        await admin.from("agent_inbox_items").insert({
          organization_id: organizationId,
          kind: "handoff",
          severity: "critical",
          title: titulo,
          body: corpo,
          ...(linha.conversation_id ? { ref_kind: "conversation", ref_id: linha.conversation_id } : {}),
        }),
      );
    },
  };
}
