import { moveLeadHandler } from "@/app/api/v1/leads/_handler";
import { logger } from "@/lib/logger";
import { recuperacao } from "@/lib/metrics/recuperadas";
import type { createAdminClient } from "@/lib/supabase/admin";

import { ETAPAS_DA_AGENDA, type EtapaDaAgenda } from "./funil-do-salao";
import { leadPelaAgendaLigado, marcarLeadsDaAgenda, portasDoLeadPelaAgenda } from "./lead-pela-agenda";
import { fetchFreshaJson } from "./sync-catalogo";

/**
 * O funil do salão segue o que está na agenda da Fresha, e não a leitura de uma IA: horário marcado,
 * comparecimento, falta e cancelamento são fatos. É também o que decide o Lead e a Compra da Meta.
 */
export interface Visita {
  agendamento_id: string;
  /** Telefone sem o nono dígito, ou `contato:<id>` para cadastro salvo sem telefone. */
  cliente: string | null;
  /** Hora do salão, `AAAA-MM-DDTHH:MM`. */
  inicio: string;
  status: string;
  servico: string;
  preco_centavos: number;
  /** Só no agendamento criado nas últimas 24 horas. */
  criado_em?: string | null;
}

export interface Situacao {
  etapa: EtapaDaAgenda;
  /** Identifica o acontecimento: o mesmo não move o cartão duas vezes. */
  visita: string;
  agendamentos: string[];
  /** Dia do último horário (AAAA-MM-DD). */
  dia: string;
  valorCentavos: number;
  /** Preço dos horários ainda por vir: não é venda, só mede o que o follow-up trouxe. */
  previstoCentavos?: number;
}

const AVALIACAO = /avalia|teste de mecha/i;
const DIAS_ATRAS = 7;
const DIAS_A_FRENTE = 85;
const DIAS_POR_CONSULTA = 31;
const DIA_MS = 86_400_000;

const dia = (v: Visita) => v.inicio.slice(0, 10);
const ultimoDia = (visitas: Visita[]) => visitas.map(dia).sort().at(-1) ?? "";

function situacao(etapa: EtapaDaAgenda, visitas: Visita[], valorCentavos = 0): Situacao {
  const agendamentos = [...new Set(visitas.map((v) => v.agendamento_id))].sort();
  return { etapa, visita: `${etapa}:${agendamentos.join(",")}`, agendamentos, dia: ultimoDia(visitas), valorCentavos };
}

/**
 * `desde`: abertura do negócio, na hora do salão. Visita de dia anterior é de outro atendimento; a do mesmo
 * dia conta, porque muita cliente escreve quando já está no salão. `jaContadas`: agendamentos que já
 * fecharam outro negócio dela, para a mesma visita não virar duas vendas.
 */
export function situacaoPelaAgenda(
  visitas: Visita[],
  desde: string,
  hoje: string,
  jaContadas: ReadonlySet<string> = new Set(),
): Situacao | null {
  const minhas = visitas.filter((v) => dia(v) >= desde.slice(0, 10) && !jaContadas.has(v.agendamento_id));
  const feitas = minhas.filter((v) => v.status === "COMPLETED");
  const faltas = minhas.filter((v) => v.status === "NO_SHOW");
  const marcadas = minhas.filter((v) => !feitas.includes(v) && !faltas.includes(v) && dia(v) >= hoje);

  const ultimaFeita = feitas.filter((v) => dia(v) === ultimoDia(feitas));
  const esperaOrcamento =
    ultimaFeita.some((v) => AVALIACAO.test(v.servico)) &&
    !ultimaFeita.some((v) => /mecha/i.test(v.servico) && !AVALIACAO.test(v.servico));

  if (ultimaFeita.length > 0 && !esperaOrcamento) {
    return situacao("compareceu", ultimaFeita, feitas.reduce((total, v) => total + v.preco_centavos, 0));
  }
  if (marcadas.length > 0) {
    return { ...situacao("agendado", marcadas), previstoCentavos: marcadas.reduce((total, v) => total + v.preco_centavos, 0) };
  }
  if (ultimoDia(faltas) > ultimoDia(feitas)) {
    return situacao("follow_up", faltas.filter((v) => dia(v) === ultimoDia(faltas)));
  }
  return ultimaFeita.length > 0 ? situacao("orcamento", ultimaFeita) : null;
}

/** A mesma chave de `_chave_telefone` em `fresha_api/mcp_endpoint.py`. */
export function chaveDoContato(telefone: string | null, contatoId: string): string {
  const d = (telefone ?? "").replace(/\D/g, "");
  if (!d) return `contato:${contatoId}`;
  return /^55\d{10,11}$/.test(d) ? `55${d.slice(2, 4)}${d.slice(-8)}` : d;
}

/** Pelo telefone ou pelo agendamento já conhecido: a equipe troca telefone de cadastro, e o agendamento fica. */
export function visitasDoNegocio(visitas: Visita[], chave: string, conhecidos: string[]): Visita[] {
  return visitas.filter((v) => v.cliente === chave || conhecidos.includes(v.agendamento_id));
}

export function horaDoSalao(instante: Date, fuso: string): string {
  return instante.toLocaleString("sv-SE", { timeZone: fuso }).slice(0, 16).replace(" ", "T");
}

export interface ResultadoDoFunil {
  ok: boolean;
  negocios: number;
  movidos: Array<{ lead_id: string; etapa: EtapaDaAgenda }>;
  falhas: number;
  /** Conversas que vão ganhar a etiqueta "Lead" por agendamento feito direto na Fresha. */
  leads: number;
  erro?: string;
}

type Admin = ReturnType<typeof createAdminClient>;
type Marca = { visita: string; agendamentos: string[]; dia?: string };
interface Negocio {
  id: string;
  stage_id: string;
  created_at: string;
  updated_at: string;
  value_cents: number | null;
  source_metadata: Record<string, unknown> | null;
  contact_id: string;
  contacts: { phone_number: string | null } | null;
}

const consultaFresha = <T>(caminho: string) =>
  fetchFreshaJson<T>(
    `${(process.env.FRESHA_API_BASE_URL ?? "").trim().replace(/\/+$/, "")}${caminho}`,
    (process.env.FRESHA_API_KEY ?? "").trim(),
  );

async function lerVisitas(agora: Date, fuso: string): Promise<{ visitas: Visita[] } | { erro: string }> {
  const data = (dias: number) => horaDoSalao(new Date(agora.getTime() + dias * DIA_MS), fuso).slice(0, 10);
  const janelas: Array<{ de: string; ate: string }> = [];
  for (let d = -DIAS_ATRAS; d <= DIAS_A_FRENTE; d += DIAS_POR_CONSULTA) {
    janelas.push({ de: data(d), ate: data(Math.min(d + DIAS_POR_CONSULTA - 1, DIAS_A_FRENTE)) });
  }
  return lerVisitasDasJanelas(janelas);
}

/** Cada janela tem no máximo 31 dias, com as duas pontas dentro. */
export async function lerVisitasDasJanelas(
  janelas: Array<{ de: string; ate: string }>,
): Promise<{ visitas: Visita[] } | { erro: string }> {
  const respostas = await Promise.all(
    janelas.map((j) => consultaFresha<Visita[]>(`/visitas?inicio=${j.de}&fim=${j.ate}`)),
  );
  const visitas: Visita[] = [];
  for (const r of respostas) {
    // Agenda pela metade pareceria cancelamento: ou vem tudo, ou nada se move.
    if (!r.ok) return { erro: `fresha_api respondeu ${r.status}: ${r.erro}` };
    visitas.push(...r.data);
  }
  return { visitas };
}

async function moverNegocio(
  admin: Admin,
  organizationId: string,
  lead: Negocio,
  s: Situacao,
  etapas: Map<string, string>,
  requestId: string,
): Promise<boolean> {
  const destino = etapas.get(ETAPAS_DA_AGENDA[s.etapa]);
  if (!destino) throw new Error(`o funil não tem a etapa ${ETAPAS_DA_AGENDA[s.etapa]}`);
  const marca = lead.source_metadata?.fresha_funil as Marca | undefined;
  // Horário de pé é fato e vale sempre; nos outros casos, quem mexeu no cartão depois tem razão.
  if (marca?.visita === s.visita && s.etapa !== "agendado") return false;

  let versao = lead.updated_at;
  const gravar = async (campos: { value_cents?: number; source_metadata?: Record<string, unknown> }) => {
    const { data, error } = await admin
      .from("crm_leads")
      .update(campos as never)
      .eq("id", lead.id)
      .eq("organization_id", organizationId)
      .eq("updated_at", versao)
      .select("updated_at")
      .maybeSingle();
    if (error || !data) throw new Error(error?.message ?? "o negócio mudou durante a gravação");
    versao = data.updated_at as string;
  };

  // O valor entra antes do fechamento: é ele que sai na Compra enviada à Meta.
  if (s.etapa === "compareceu" && s.valorCentavos > 0 && lead.value_cents !== s.valorCentavos) {
    await gravar({ value_cents: s.valorCentavos });
  }
  const moveu = lead.stage_id !== destino;
  if (moveu) {
    const movido = await moveLeadHandler(
      admin as never,
      { organization_id: organizationId, actor: { type: "webhook_source", id: "fresha-funil" }, requestId },
      lead.id,
      { to_stage_id: destino, reason: "agenda da Fresha" } as never,
    );
    versao = movido.updated_at as string;
  }
  // A marca vem depois de mover: se o movimento falhar, a próxima rodada tenta de novo.
  if (marca?.visita !== s.visita || marca.dia !== s.dia) {
    const agendou = marca?.visita !== s.visita && (s.etapa === "agendado" || s.etapa === "compareceu");
    const recuperada = agendou ? recuperacao(lead.source_metadata, s.previstoCentavos ?? s.valorCentavos, new Date()) : null;
    await gravar({
      source_metadata: {
        ...lead.source_metadata,
        fresha_funil: { visita: s.visita, agendamentos: s.agendamentos, dia: s.dia } satisfies Marca,
        ...(recuperada ? { recuperada } : {}),
      },
    });
  }
  return moveu;
}

/** Sumiu da agenda: só vira follow-up quando a própria Fresha confirma o cancelamento. */
async function cancelamento(lead: Negocio): Promise<Situacao | null> {
  const marca = lead.source_metadata?.fresha_funil as Marca | undefined;
  if (!marca?.visita.startsWith("agendado:")) return null;
  for (const id of marca.agendamentos) {
    const r = await consultaFresha<{ status?: string }>(`/agendamentos/${encodeURIComponent(id)}`);
    if (!r.ok || r.data.status !== "CANCELLED") return null;
  }
  return {
    etapa: "follow_up",
    visita: `cancelou:${marca.agendamentos.join(",")}`,
    agendamentos: marca.agendamentos,
    dia: marca.dia ?? "",
    valorCentavos: 0,
  };
}

export async function sincronizarFunilPelaAgenda(
  admin: Admin,
  organizationId: string,
  requestId: string,
  agora = new Date(),
): Promise<ResultadoDoFunil> {
  const resultado: ResultadoDoFunil = { ok: true, negocios: 0, movidos: [], falhas: 0, leads: 0 };
  const falhou = (erro: string) => ({ ...resultado, ok: false, erro });
  if (!process.env.FRESHA_API_BASE_URL?.trim() || !process.env.FRESHA_API_KEY?.trim()) return resultado;

  const { data: etapasDoBanco, error: erroEtapas } = await admin
    .from("crm_stages")
    .select("id, slug, pipeline_id")
    .eq("organization_id", organizationId)
    .eq("is_archived", false)
    .in("slug", Object.values(ETAPAS_DA_AGENDA));
  if (erroEtapas) return falhou(erroEtapas.message);
  const funil = etapasDoBanco.find((e) => e.slug === ETAPAS_DA_AGENDA.agendado)?.pipeline_id;
  if (!funil) return resultado;
  const etapas = new Map(etapasDoBanco.filter((e) => e.pipeline_id === funil).map((e) => [e.slug, e.id]));

  const { data: abertos, error } = await admin
    .from("crm_leads")
    .select(
      "id, stage_id, created_at, updated_at, value_cents, source_metadata, contact_id, contacts!inner(phone_number)",
    )
    .eq("organization_id", organizationId)
    .eq("pipeline_id", funil)
    .eq("status", "open")
    .order("created_at", { ascending: false })
    .limit(1000);
  if (error) return falhou(error.message);
  // Um cartão por cliente: o mais recente é o atendimento em curso.
  const porContato = new Map<string, Negocio>();
  for (const l of abertos as unknown as Negocio[]) if (!porContato.has(l.contact_id)) porContato.set(l.contact_id, l);
  resultado.negocios = porContato.size;

  const { data: fechados, error: erroFechados } = await admin
    .from("crm_leads")
    .select("source_metadata")
    .eq("organization_id", organizationId)
    .eq("pipeline_id", funil)
    .neq("status", "open")
    .gte("closed_at", new Date(agora.getTime() - (DIAS_ATRAS + 1) * DIA_MS).toISOString())
    .limit(1000);
  if (erroFechados) return falhou(erroFechados.message);
  const jaContadas = new Set(
    fechados.flatMap((l) => (l.source_metadata as { fresha_funil?: Marca } | null)?.fresha_funil?.agendamentos ?? []),
  );

  const { data: org } = await admin.from("organizations").select("timezone").eq("id", organizationId).maybeSingle();
  const fuso = org?.timezone || "America/Campo_Grande";
  const lidas = await lerVisitas(agora, fuso);
  if ("erro" in lidas) return falhou(lidas.erro);
  if (leadPelaAgendaLigado()) {
    const leads = await marcarLeadsDaAgenda(lidas.visitas, portasDoLeadPelaAgenda(admin as never, organizationId));
    resultado.leads = leads.marcadas;
    resultado.falhas += leads.falhas;
  }
  const hoje = horaDoSalao(agora, fuso).slice(0, 10);
  for (const lead of porContato.values()) {
    try {
      const minhas = visitasDoNegocio(
        lidas.visitas,
        chaveDoContato(lead.contacts?.phone_number ?? null, lead.contact_id),
        (lead.source_metadata?.fresha_funil as Marca | undefined)?.agendamentos ?? [],
      );
      const s =
        situacaoPelaAgenda(minhas, horaDoSalao(new Date(lead.created_at), fuso), hoje, jaContadas) ??
        (lead.stage_id === etapas.get(ETAPAS_DA_AGENDA.agendado) ? await cancelamento(lead) : null);
      if (s && (await moverNegocio(admin, organizationId, lead, s, etapas, requestId))) {
        resultado.movidos.push({ lead_id: lead.id, etapa: s.etapa });
      }
    } catch (err) {
      resultado.falhas += 1;
      logger.error("[fresha-funil] negócio não movido", {
        organization_id: organizationId,
        lead_id: lead.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return resultado;
}
