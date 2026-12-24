import type { SupabaseClient } from "@supabase/supabase-js";

import { eventoDaEtapaMeta } from "@/lib/conversoes/regras-meta";

/**
 * O funil do salão andando sozinho: quem conversa com a cliente só conversa, e o Operador (outra
 * chamada de IA, que nunca fala com ela) lê a conversa depois e move o cartão até "Escolhendo horário".
 * Dali em diante quem move é a agenda da Fresha.
 */
/** Só o que serve para conversar: cada ferramenta a mais é lida, e paga, em toda resposta. */
export const FERRAMENTAS_DA_CONVERSA = ["crm_get_contact", "crm_propose_contact_field"];

export const FERRAMENTAS_DO_OPERADOR = [
  "crm_list_pipelines",
  "crm_list_leads",
  "crm_get_lead",
  "crm_create_lead",
  "crm_update_lead",
  "crm_move_lead_stage",
];

export const MODELO_DA_RAVENA = "gpt-6-luna";
/** Um décimo do preço. Faz o que a cliente não vê; medido em 23/12/2026, era 60% do gasto da conversa. */
export const MODELO_DOS_BASTIDORES = "gpt-6-luna";
/** Funções (`lib/ai/pontos/registro.ts`) que rodam no modelo dos bastidores. O Operador tem campo próprio. */
export const FUNCOES_DOS_BASTIDORES = ["checkpoint", "sentiment_classify"];

export const PAPEIS_DA_RAVENA = {
  operator_enabled: true,
  operator_model: MODELO_DOS_BASTIDORES,
  operator_tool_ids: FERRAMENTAS_DO_OPERADOR,
};

/** Slugs das etapas que a agenda da Fresha comanda (`funil-pela-agenda.ts`). A IA não move para elas. */
export const ETAPAS_DA_AGENDA = {
  agendado: "agendamento-marcado",
  orcamento: "orcamento-pendente",
  compareceu: "compareceu",
  follow_up: "follow-up",
} as const;
export type EtapaDaAgenda = keyof typeof ETAPAS_DA_AGENDA;

/** O Operador decide a etapa por este texto (`crm_stages.description`); sem ele, não tem régua. */
export const CRITERIOS_DAS_ETAPAS: Record<string, string> = {
  new: "A cliente acabou de mandar a primeira mensagem e ainda não recebeu resposta.",
  contacted: "A Ravena ou a equipe já respondeu, mas a cliente ainda não disse o que procura.",
  qualifying: "A cliente contou o que quer fazer, falou do cabelo ou tirou dúvida sobre um serviço ou preço.",
  qualified: "A cliente disse que quer marcar ou perguntou por dia, horário ou vaga.",
  negotiating: "Horários foram oferecidos e a cliente está escolhendo, ou entrou na lista de espera.",
  lost: "A cliente disse que não quer mais ou pediu para não receber mensagens. Demora para responder não é desistência.",
};

/** `agent_stage_hint` vazio em todas: quem move é a agenda (ou a automação), nunca a leitura da IA. */
export const ETAPAS_AUTOMATICAS = [
  {
    slug: ETAPAS_DA_AGENDA.agendado,
    name: "Agendamento Marcado",
    position: 6000,
    is_won: false,
    description: "O horário está na agenda da Fresha. É aqui que o Lead vai para o Facebook.",
  },
  {
    slug: ETAPAS_DA_AGENDA.orcamento,
    name: "Orçamento pendente",
    position: 6200,
    is_won: false,
    description: "Fez avaliação ou teste de mechas. Falta passar o preço para ela marcar.",
  },
  {
    slug: ETAPAS_DA_AGENDA.compareceu,
    name: "Compareceu",
    position: 6400,
    is_won: true,
    description: "O atendimento foi concluído na Fresha. É aqui que a Compra, com o valor, vai para o Facebook.",
  },
  {
    slug: ETAPAS_DA_AGENDA.follow_up,
    name: "Follow-up",
    position: 6600,
    is_won: false,
    description: "Parou de responder, faltou ou cancelou. Volta sozinha para a conversa quando responder.",
  },
] as const;

export const DIAS_SEM_RESPOSTA = 2;

/** As duas regras do Follow-up são automações comuns: a equipe muda o prazo em Automações. */
export function automacoesDoFollowUp(funil: string, etapa: (slug: string) => string) {
  const followUp = etapa(ETAPAS_DA_AGENDA.follow_up);
  const moverPara = (stage_id: string) => [
    { type: "create_or_move_lead", config: { pipeline_id: funil, stage_id } },
  ];
  return [
    {
      name: "Sem resposta: mandar para Follow-up",
      trigger_event: "lead.silent_for",
      trigger_config: { dias: DIAS_SEM_RESPOSTA, direcao: "do_cliente", pipeline_id: funil },
      conditions: [followUp, etapa(ETAPAS_DA_AGENDA.agendado), etapa(ETAPAS_DA_AGENDA.orcamento)].map((value) => ({
        field: "lead.stage_id",
        op: "neq",
        value,
      })),
      actions: moverPara(followUp),
    },
    {
      name: "Voltou a responder: sair do Follow-up",
      trigger_event: "message.received",
      trigger_config: {},
      conditions: [{ field: "lead.stage_id", op: "eq", value: followUp }],
      actions: moverPara(etapa("entendendo-o-caso")),
    },
  ];
}

/** Cria o que falta no funil "Agendamentos". Rodar de novo não duplica nem desfaz ajuste da equipe. */
export async function montarFunilDoSalao(admin: SupabaseClient, organizationId: string): Promise<void> {
  const conferir = <T>({ data, error }: { data: T; error: { message: string } | null }): NonNullable<T> => {
    if (error || data === null) throw new Error(`Erro ao montar o funil: ${error?.message ?? "sem resposta do banco"}`);
    return data as NonNullable<T>;
  };
  const { id: funil } = conferir(
    await admin
      .from("crm_pipelines")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("slug", "agendamentos")
      .single(),
  );
  const lerEtapas = async () =>
    conferir(
      await admin
        .from("crm_stages")
        .select("id, slug, is_won, description")
        .eq("organization_id", organizationId)
        .eq("pipeline_id", funil),
    );

  const existentes = new Map((await lerEtapas()).map((e) => [e.slug as string, e]));
  // Em ordem: "Agendamento Marcado" deixa de ser ganho antes de "Compareceu" nascer; o banco só aceita um.
  for (const etapa of ETAPAS_AUTOMATICAS) {
    const atual = existentes.get(etapa.slug);
    if (!atual) {
      conferir(
        await admin
          .from("crm_stages")
          .insert({ ...etapa, organization_id: organizationId, pipeline_id: funil })
          .select("id"),
      );
    } else if (atual.is_won !== etapa.is_won) {
      const { is_won, description } = etapa;
      conferir(
        await admin
          .from("crm_stages")
          .update({ is_won, description, agent_stage_hint: null })
          .eq("id", atual.id)
          .eq("organization_id", organizationId)
          .select("id"),
      );
    }
  }
  for (const [passo, description] of Object.entries(CRITERIOS_DAS_ETAPAS)) {
    conferir(
      await admin
        .from("crm_stages")
        .update({ description })
        .eq("organization_id", organizationId)
        .eq("pipeline_id", funil)
        .eq("agent_stage_hint", passo)
        .is("description", null)
        .select("id"),
    );
  }

  const ids = new Map((await lerEtapas()).map((e) => [e.slug as string, e.id as string]));
  const etapa = (slug: string) => {
    const id = ids.get(slug);
    if (!id) throw new Error(`O funil não tem a etapa ${slug}`);
    return id;
  };

  const regras = conferir(
    await admin.from("automation_rules").select("name").eq("organization_id", organizationId),
  ).map((r) => r.name);
  const novas = automacoesDoFollowUp(funil, etapa).filter((r) => !regras.includes(r.name));
  if (novas.length > 0) {
    conferir(
      await admin
        .from("automation_rules")
        .insert(novas.map((r) => ({ ...r, organization_id: organizationId, is_active: true })))
        .select("id"),
    );
  }

  const agendado = etapa(ETAPAS_DA_AGENDA.agendado);
  conferir(
    await admin
      .from("meta_ads_conversion_rules")
      .upsert(
        {
          organization_id: organizationId,
          stage_id: agendado,
          event_name: eventoDaEtapaMeta(agendado),
          meta_event: "LeadSubmitted",
          meta_event_da_pagina: "Lead",
          enabled: true,
        },
        { onConflict: "organization_id,stage_id", ignoreDuplicates: true },
      )
      .select("id"),
  );
}
