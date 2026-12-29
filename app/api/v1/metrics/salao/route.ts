/**
 * GET /api/v1/metrics/salao?de=AAAA-MM-DD&ate=AAAA-MM-DD&comparar=mes_anterior
 *
 * O painel do salão em Desempenho: agendamentos, atendimentos, faltas e valor pela agenda da Fresha, e o
 * funil de quem chamou no WhatsApp, cada um com o período de comparação.
 *
 * Manager+, porque mostra o faturamento da empresa inteira. Leitura pura: sem audit. O client de serviço
 * só recebe a organização da sessão, e a agenda só abre para a organização dona da ligação com a Fresha.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { env } from "@/lib/env";
import { lerVisitasDasJanelas } from "@/lib/fresha/funil-pela-agenda";
import { resolverOrganizacaoPadraoFresha } from "@/lib/fresha/sync-catalogo";
import { ETAPAS_DA_AGENDA } from "@/lib/fresha/funil-do-salao";
import { traduzir } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import {
  COMPARACOES,
  diasDoPeriodo,
  janelasDeConsulta,
  MAXIMO_DE_DIAS_DO_PAINEL,
  periodoComparado,
  resumoDaAgenda,
  type PainelDoSalao,
  type Periodo,
  type ResumoDoWhatsapp,
} from "@/lib/metrics/painel-do-salao";
import { resumoDasRecuperadas, type CartaoChamado } from "@/lib/metrics/recuperadas";
import { createAdminClient } from "@/lib/supabase/admin";
import { fusoUtilizavel } from "@/lib/tempo/fusos";

export const dynamic = "force-dynamic";

const querySchema = z
  .object({ de: z.iso.date(), ate: z.iso.date(), comparar: z.enum(COMPARACOES).default("mes_anterior") })
  .refine((q) => q.de <= q.ate && diasDoPeriodo(q.de, q.ate) <= MAXIMO_DE_DIAS_DO_PAINEL);

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "metrics" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const parsed = querySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!parsed.success) {
    return fail("validation_failed", t("Escolha um período de até 92 dias, com o início antes do fim."), 422, { requestId });
  }
  const { de, ate, comparar } = parsed.data;
  const organizationId = authz.org.orgId;
  if (!env.FRESHA_API_BASE_URL || !env.FRESHA_API_KEY || (await resolverOrganizacaoPadraoFresha()) !== organizationId) {
    return fail("not_found", t("A agenda do salão não está ligada nesta empresa."), 404, { requestId });
  }

  const admin = createAdminClient();
  const { data: org } = await admin.from("organizations").select("timezone").eq("id", organizationId).maybeSingle();
  const fuso = fusoUtilizavel(org?.timezone);
  const comparado = periodoComparado(de, ate, comparar);

  const agenda = async (p: Periodo) => {
    const lidas = await lerVisitasDasJanelas(janelasDeConsulta(p.de, p.ate));
    if ("erro" in lidas) throw new Error(lidas.erro);
    return resumoDaAgenda(lidas.visitas);
  };
  const whatsapp = async (p: Periodo) => {
    const { data, error } = await admin.rpc("fn_painel_do_salao_whatsapp", {
      p_org: organizationId,
      p_de: p.de,
      p_ate: p.ate,
      p_fuso: fuso,
      p_ignorar: [env.ORCAMENTO_DE_MECHAS_PARA.trim()].filter(Boolean),
    });
    if (error) throw new Error(error.message);
    return data as unknown as ResumoDoWhatsapp;
  };

  const recuperadas = async () => {
    const { data, error } = await admin
      .from("crm_leads")
      .select("contact_id, status, value_cents, source_metadata, crm_stages!crm_leads_stage_id_fkey!inner(slug)")
      .eq("organization_id", organizationId)
      .not("source_metadata->chamadas", "is", null)
      .order("updated_at", { ascending: false })
      .limit(1000);
    if (error) throw new Error(error.message);
    const cartoes = data.map((l): CartaoChamado => {
      const dados = l.source_metadata as unknown as Pick<CartaoChamado, "chamadas"> & Partial<CartaoChamado>;
      const etapa = (l.crm_stages as unknown as { slug: string }).slug;
      return {
        contato: l.contact_id as string,
        chamadas: dados.chamadas,
        recuperada: dados.recuperada ?? null,
        valorCentavos: l.value_cents,
        situacao:
          etapa === ETAPAS_DA_AGENDA.compareceu ? "veio" : etapa === ETAPAS_DA_AGENDA.agendado ? "marcada" : "outra",
      };
    });
    return resumoDasRecuperadas(cartoes, { de, ate }, fuso);
  };

  try {
    const [agendaAtual, agendaAnterior, zapAtual, zapAnterior, voltaram] = await Promise.all([
      agenda({ de, ate }),
      comparado ? agenda(comparado) : null,
      whatsapp({ de, ate }),
      comparado ? whatsapp(comparado) : null,
      recuperadas(),
    ]);
    const temHistorico = !!comparado && !!zapAtual.desde && zapAtual.desde <= comparado.de;
    const painel: PainelDoSalao = {
      periodo: { de, ate },
      comparado,
      agenda: { atual: agendaAtual, anterior: agendaAnterior },
      whatsapp: { atual: zapAtual, anterior: temHistorico ? zapAnterior : null },
      recuperadas: voltaram,
    };
    return ok(painel, { requestId });
  } catch (err) {
    logger.error("[metrics/salao] painel não calculado", {
      organization_id: organizationId,
      error: err instanceof Error ? err.message : String(err),
    });
    return fail("internal_error", t("Não consegui ler a agenda do salão agora."), 502, { requestId });
  }
}
