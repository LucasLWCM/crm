import type { SupabaseClient } from "@supabase/supabase-js";

import { idDaOcorrencia } from "@/lib/agendamento-mensagem/envio";

import { FUSO_DO_SALAO } from "./confirmacao-de-horario";
import { ETAPAS_DA_AGENDA } from "./funil-do-salao";
import { canaisDeAtendimento } from "./numero-do-salao";
import type { LinhaDoOrcamento, PortasDoOrcamento, TesteDeMechas } from "./orcamento-de-mechas";
import { JANELA_DAS_ORDENS_MS } from "./ordens-do-gerente";
import { fetchFreshaJson } from "./sync-catalogo";
import { lido, whatsappDaGerencia } from "./whatsapp-da-gerencia";

/** O mundo real da cobrança de orçamentos: agenda da Fresha, banco e WhatsApp. */
const COLUNAS = "id, cliente_id, dia, status, orcamento, rodada, visto_ate, perguntas";

interface CartaoDoFunil {
  id: string;
  title: string;
  contact_id: string;
  stage_id: string;
  stage_changed_at: string | null;
  created_at: string;
  source_metadata: { fresha_funil?: { visita?: string } } | null;
  contacts: { phone_number: string | null } | null;
}

/**
 * Os cartões que uma pessoa colocou em "Orçamento pendente". A rotina da agenda também põe gente ali depois de
 * uma avaliação, e avaliação não pede orçamento: esses ficam de fora.
 */
async function cartoesDaEquipe(admin: SupabaseClient, organizationId: string): Promise<TesteDeMechas[]> {
  const etapas = lido(
    await admin
      .from("crm_stages")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("slug", ETAPAS_DA_AGENDA.orcamento)
      .eq("is_archived", false),
  );
  if (!etapas?.length) return [];
  const cartoes = (lido(
    await admin
      .from("crm_leads")
      .select("id, title, contact_id, stage_id, stage_changed_at, created_at, source_metadata, contacts!inner(phone_number)")
      .eq("organization_id", organizationId)
      .eq("status", "open")
      .in("stage_id", etapas.map((e) => e.id as string))
      .order("stage_changed_at")
      .limit(200),
  ) ?? []) as unknown as CartaoDoFunil[];
  if (cartoes.length === 0) return [];

  const numeros = new Map((await canaisDeAtendimento(admin, organizationId)).map((c) => [c.id, c.numero]));
  const lidos = await Promise.all(
    cartoes.map(async (c): Promise<TesteDeMechas | null> => {
      const entrada = lido(
        await admin
          .from("crm_lead_activities")
          .select("actor_kind, created_at")
          .eq("organization_id", organizationId)
          .eq("lead_id", c.id)
          .eq("type", "stage_changed")
          .eq("payload->>to_stage_id", c.stage_id)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
      );
      // Mover em lote não deixa registro no cartão; o que a agenda moveu deixa a marca da visita.
      const aMao = entrada ? entrada.actor_kind === "user" : !c.source_metadata?.fresha_funil?.visita?.startsWith("orcamento:");
      if (!aMao) return null;
      const conversas = lido(
        await admin
          .from("conversations")
          .select("channel_session_id")
          .eq("organization_id", organizationId)
          .eq("contact_id", c.contact_id)
          .in("channel_session_id", [...numeros.keys()])
          .order("last_message_at", { ascending: false, nullsFirst: false })
          .limit(1),
      );
      const quando = new Date((entrada?.created_at as string | undefined) ?? c.stage_changed_at ?? c.created_at);
      return {
        cliente_id: `funil:${c.id}`,
        nome: c.title.trim(),
        telefone: c.contacts?.phone_number ?? null,
        dia: quando.toLocaleString("sv-SE", { timeZone: FUSO_DO_SALAO }).slice(0, 10),
        hora: "",
        profissional: "",
        numero: numeros.get(conversas?.[0]?.channel_session_id as string) ?? "shirley",
      };
    }),
  );
  return lidos.filter((t): t is TesteDeMechas => t !== null);
}

/** A última rodada em que a agenda foi lida. Reiniciar o app só faz ler de novo: a linha é única por cliente e dia. */
let ultimaColheita = "";

export function portasDoOrcamento(admin: SupabaseClient, organizationId: string, telefoneDaEquipe: string): PortasDoOrcamento {
  const tabela = () => admin.from("orcamentos_de_mechas");
  const { canal, enviar, mensagens, avisoDepoisDe } = whatsappDaGerencia(admin, organizationId, telefoneDaEquipe);

  const portas: PortasDoOrcamento = {
    agora: () => new Date(),
    canalPronto: async (numero) => Boolean(await canal(numero)),
    testes: async (desde) => {
      const base = (process.env.FRESHA_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
      const r = await fetchFreshaJson<TesteDeMechas[]>(`${base}/testes-de-mechas?desde=${desde}`, (process.env.FRESHA_API_KEY ?? "").trim());
      if (!r.ok) throw new Error(`a agenda da Fresha não respondeu (${r.status})`);
      return r.data;
    },
    cartoes: () => cartoesDaEquipe(admin, organizationId),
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
      const todas = await mensagens(depoisDe);
      if (todas.length === 0) return [];
      const vistas = new Map(
        (lido(
          await admin
            .from("ordens_do_gerente")
            .select("mensagem_id, tipo")
            .eq("organization_id", organizationId)
            .in("mensagem_id", todas.map((m) => m.id)),
        ) ?? []).map((o) => [o.mensagem_id as string, o.tipo as string]),
      );
      // O mesmo número manda ordens sobre a agenda. Só é do orçamento o que a rotina das ordens já leu e deixou passar.
      return todas.filter((m) => (vistas.has(m.id) ? vistas.get(m.id) === "ignorada" : Date.now() - Date.parse(m.em) > JANELA_DAS_ORDENS_MS));
    },
    avisoDepoisDe,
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
