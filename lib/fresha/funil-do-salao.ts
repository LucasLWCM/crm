import type { SupabaseClient } from "@supabase/supabase-js";

import { eventoDaEtapaMeta } from "@/lib/conversoes/regras-meta";

/**
 * O funil do salão andando sozinho: o cartão nasce em "Conversando"; quando a conversa esfria sem
 * horário, `motivo-da-parada.ts` escolhe a coluna do porquê; horário, comparecimento, falta e
 * cancelamento vêm da agenda da Fresha (`funil-pela-agenda.ts`). A Ravena e o Operador não movem.
 */
/** Só o que serve para conversar: cada ferramenta a mais é lida, e paga, em toda resposta. */
export const FERRAMENTAS_DA_CONVERSA = ["crm_get_contact", "crm_propose_contact_field"];

export const FERRAMENTAS_DO_OPERADOR = [
  "crm_list_pipelines",
  "crm_list_leads",
  "crm_get_lead",
  "crm_create_lead",
  "crm_update_lead",
  // Só libera a anotação do atendimento (`update_lead_state`): o Operador nunca recebe a ferramenta de mover.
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
  follow_up: "remarcar",
} as const;
export type EtapaDaAgenda = keyof typeof ETAPAS_DA_AGENDA;

/** Para onde vai quem não agendou, pelo motivo lido na conversa. */
export const ETAPAS_DO_MOTIVO = {
  parou: "parou-de-responder",
  preco: "so-perguntou-preco",
  depois: "agendar-depois",
  sem_horario: "sem-horario",
  remarcar: ETAPAS_DA_AGENDA.follow_up,
  desistiu: "nao-vai-agendar",
  ja_atendida: "nao-vai-agendar",
  nao_cliente: "nao-vai-agendar",
} as const;

/** Motivos de perda deste funil: o banco só aceita os que estão em `settings.lost_reasons`. */
export const MOTIVOS_DE_ENCERRAR = {
  desistiu: "Não quer agendar",
  ja_atendida: "Já atendida, só respondeu",
  nao_cliente: "Não é cliente",
} as const;

/** `agent_stage_hint` fica vazio em todas: o passo interno da IA não pode tirar ninguém de "Agendado". */
export const ETAPAS_DO_FUNIL = [
  {
    slug: "conversando",
    antes: "novo-contato",
    name: "Conversando",
    position: 1000,
    color: "#3b82f6",
    description: "Conversa em andamento, ou esperando resposta nossa.",
  },
  {
    slug: ETAPAS_DO_MOTIVO.parou,
    name: "Parou de responder",
    position: 2000,
    color: "#f59e0b",
    description: "Queria marcar ou perguntou, e não respondeu mais há um dia.",
  },
  {
    slug: ETAPAS_DO_MOTIVO.preco,
    name: "Só perguntou preço",
    position: 3000,
    color: "#a855f7",
    description: "Perguntou o preço, agradeceu ou disse que está pesquisando.",
  },
  {
    slug: ETAPAS_DO_MOTIVO.depois,
    name: "Vai agendar depois",
    position: 4000,
    color: "#06b6d4",
    description: "Disse que agenda mais para frente. A data no cartão é o dia de chamar.",
  },
  {
    slug: ETAPAS_DO_MOTIVO.sem_horario,
    name: "Sem horário",
    position: 5000,
    color: "#64748b",
    description: "Queria marcar, mas não havia vaga que servisse, ou está na lista de espera.",
  },
  {
    slug: ETAPAS_DA_AGENDA.follow_up,
    antes: "follow-up",
    name: "Remarcar",
    position: 5500,
    color: "#ef4444",
    description: "Tinha horário e cancelou, faltou ou foi desmarcada pelo salão.",
  },
  {
    slug: ETAPAS_DA_AGENDA.agendado,
    name: "Agendamento Marcado",
    position: 6000,
    color: "#22c55e",
    description: "O horário está na agenda da Fresha. É aqui que o Lead vai para o Facebook.",
  },
  {
    slug: ETAPAS_DA_AGENDA.orcamento,
    name: "Orçamento pendente",
    position: 6200,
    color: "#ec4899",
    description: "Fez avaliação ou teste de mechas. Falta passar o preço para ela marcar.",
  },
  {
    slug: ETAPAS_DA_AGENDA.compareceu,
    name: "Compareceu",
    position: 6400,
    color: "#15803d",
    is_won: true,
    description: "O atendimento foi concluído na Fresha. É aqui que a Compra, com o valor, vai para o Facebook.",
  },
  {
    slug: ETAPAS_DO_MOTIVO.desistiu,
    name: "Não vai agendar",
    position: 7000,
    color: "#78716c",
    is_lost: true,
    description: "Não quer mais, já foi atendida e só respondeu, ou não é cliente. O motivo está no cartão.",
  },
] as const;

/** As etapas de conversa de antes, que viraram "Conversando". */
const ETAPAS_APOSENTADAS = ["ja-respondi", "entendendo-o-caso", "quer-agendar", "escolhendo-horario"];
const REGRAS_APOSENTADAS = ["Sem resposta: mandar para Follow-up", "Voltou a responder: sair do Follow-up"];

/** Automação comum: a equipe vê e desliga em Automações. */
export function automacoesDoFunil(funil: string, etapa: (slug: string) => string) {
  const ficam = [
    "conversando",
    ETAPAS_DA_AGENDA.agendado,
    ETAPAS_DA_AGENDA.orcamento,
    ETAPAS_DA_AGENDA.compareceu,
    ETAPAS_DO_MOTIVO.desistiu,
  ];
  return [
    {
      name: "Voltou a falar: ir para Conversando",
      trigger_event: "message.received",
      trigger_config: {},
      conditions: ficam.map((slug) => ({ field: "lead.stage_id", op: "neq", value: etapa(slug) })),
      actions: [{ type: "create_or_move_lead", config: { pipeline_id: funil, stage_id: etapa("conversando") } }],
    },
  ];
}

/**
 * Cria o que falta no funil "Agendamentos" e troca as etapas antigas pelas novas. Rodar de novo não
 * duplica nem desfaz nome, cor ou ordem que a equipe mudou.
 */
export async function montarFunilDoSalao(admin: SupabaseClient, organizationId: string): Promise<void> {
  const conferir = <T>({ data, error }: { data: T; error: { message: string } | null }): NonNullable<T> => {
    if (error || data === null) throw new Error(`Erro ao montar o funil: ${error?.message ?? "sem resposta do banco"}`);
    return data as NonNullable<T>;
  };
  const { id: funil, settings } = conferir(
    await admin
      .from("crm_pipelines")
      .select("id, settings")
      .eq("organization_id", organizationId)
      .eq("slug", "agendamentos")
      .single(),
  );
  const lerEtapas = async () =>
    conferir(
      await admin
        .from("crm_stages")
        .select("id, slug, is_archived")
        .eq("organization_id", organizationId)
        .eq("pipeline_id", funil),
    );

  const daEtapa = (id: string) => ({ organization_id: organizationId, id });
  const existentes = new Map((await lerEtapas()).map((e) => [e.slug as string, e]));
  let voltaramParaLeitura = false;
  for (const { antes, ...etapa } of ETAPAS_DO_FUNIL as ReadonlyArray<
    { slug: string; antes?: string } & Record<string, unknown>
  >) {
    const atual = existentes.get(etapa.slug);
    const antiga = antes ? existentes.get(antes) : undefined;
    if (atual) {
      conferir(
        await admin
          .from("crm_stages")
          .update({ agent_stage_hint: null, description: etapa.description })
          .match(daEtapa(atual.id as string))
          .select("id"),
      );
      conferir(
        await admin
          .from("crm_stages")
          .update({ color: etapa.color })
          .match(daEtapa(atual.id as string))
          .is("color", null)
          .select("id"),
      );
    } else if (antiga) {
      conferir(
        await admin
          .from("crm_stages")
          .update({ ...etapa, agent_stage_hint: null })
          .match(daEtapa(antiga.id as string))
          .select("id"),
      );
      if (antes === "follow-up") voltaramParaLeitura = true;
    } else {
      conferir(
        await admin
          .from("crm_stages")
          .insert({ ...etapa, organization_id: organizationId, pipeline_id: funil })
          .select("id"),
      );
    }
  }

  const ids = new Map((await lerEtapas()).map((e) => [e.slug as string, e.id as string]));
  const etapa = (slug: string) => {
    const id = ids.get(slug);
    if (!id) throw new Error(`O funil não tem a etapa ${slug}`);
    return id;
  };

  // Quem estava nas etapas antigas volta para Conversando, e a leitura da conversa separa pelo motivo.
  const aposentadas = ETAPAS_APOSENTADAS.flatMap((slug) => existentes.get(slug) ?? [])
    .filter((e) => !e.is_archived)
    .map((e) => e.id as string);
  const esvaziar = [...aposentadas, ...(voltaramParaLeitura ? [etapa(ETAPAS_DA_AGENDA.follow_up)] : [])];
  if (esvaziar.length > 0) {
    conferir(
      await admin
        .from("crm_leads")
        .update({ stage_id: etapa("conversando") })
        .eq("organization_id", organizationId)
        .in("stage_id", esvaziar)
        .select("id"),
    );
  }
  if (aposentadas.length > 0) {
    conferir(
      await admin
        .from("crm_stages")
        .update({ is_archived: true, agent_stage_hint: null })
        .eq("organization_id", organizationId)
        .in("id", aposentadas)
        .select("id"),
    );
  }

  const motivos = ((settings as { lost_reasons?: unknown[] } | null)?.lost_reasons ?? []) as unknown[];
  const rotulos = motivos.map((m) => (typeof m === "string" ? m : (m as { label?: string } | null)?.label));
  const faltam = Object.values(MOTIVOS_DE_ENCERRAR).filter((m) => !rotulos.includes(m));
  if (faltam.length > 0) {
    conferir(
      await admin
        .from("crm_pipelines")
        .update({ settings: { ...(settings as object), lost_reasons: [...motivos, ...faltam] } })
        .eq("organization_id", organizationId)
        .eq("id", funil)
        .select("id"),
    );
  }

  conferir(
    await admin
      .from("automation_rules")
      .delete()
      .eq("organization_id", organizationId)
      .in("name", REGRAS_APOSENTADAS)
      .select("id"),
  );
  const regras = conferir(
    await admin.from("automation_rules").select("name").eq("organization_id", organizationId),
  ).map((r) => r.name);
  const novas = automacoesDoFunil(funil, etapa).filter((r) => !regras.includes(r.name));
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
