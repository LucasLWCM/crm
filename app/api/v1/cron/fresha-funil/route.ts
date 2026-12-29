/**
 * GET/POST /api/v1/cron/fresha-funil — move os cartões do funil pelo que está na agenda da Fresha
 * separa por motivo quem parou sem agendar (`motivo-da-parada.ts`), chama de volta quem marcou data
 * para isso (`chamar-de-volta.ts`)
 * e marca para a etiqueta "Lead" quem foi agendada direto lá. Horário em `docker/scheduler/entrypoint*.sh`. Auth: Bearer `INTERNAL_CRON_SECRET`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { sincronizarFunilPelaAgenda } from "@/lib/fresha/funil-pela-agenda";
import { chamarDeVolta, type ResultadoDaChamada } from "@/lib/fresha/chamar-de-volta";
import { separarQuemNaoAgendou, type ResultadoDaSeparacao } from "@/lib/fresha/motivo-da-parada";
import { resolverOrganizacaoPadraoFresha } from "@/lib/fresha/sync-catalogo";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { idsDeOrgsParadas } from "@/lib/organizacao/operante";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) return fail("unauthorized", "Unauthorized", 401, { requestId });

  const organizationId = await resolverOrganizacaoPadraoFresha();
  if (!organizationId) return ok({ ok: true, negocios: 0, movidos: [], falhas: 0, leads: 0 }, { requestId });

  const admin = createAdminClient();
  if ((await idsDeOrgsParadas(admin)).includes(organizationId)) {
    return ok({ ok: true, negocios: 0, movidos: [], falhas: 0, leads: 0 }, { requestId });
  }

  const resultado = await sincronizarFunilPelaAgenda(admin, organizationId, requestId);
  if (!resultado.ok) {
    return fail("internal_error", resultado.erro ?? "Falha ao ler a agenda da Fresha.", 502, { requestId });
  }
  // Depois da agenda: quem acabou de marcar já saiu de Conversando.
  let separacao: ResultadoDaSeparacao = { lidas: 0, movidos: [], falhas: 0 };
  try {
    separacao = await separarQuemNaoAgendou(admin, organizationId, requestId, env.ORCAMENTO_DE_MECHAS_PARA);
  } catch (err) {
    separacao.falhas += 1;
    logger.error("[motivo-da-parada] rodada não concluída", {
      organization_id: organizationId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
  // Por último: quem agendou ou voltou a falar já saiu de "Vai agendar depois".
  let chamadas: ResultadoDaChamada = { enviadas: 0, adiadas: 0, falhas: 0 };
  try {
    chamadas = await chamarDeVolta(admin, organizationId);
  } catch (err) {
    chamadas.falhas += 1;
    logger.error("[chamar-de-volta] rodada não concluída", {
      organization_id: organizationId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
  if (resultado.movidos.length + resultado.leads + separacao.movidos.length + chamadas.enviadas > 0) {
    await audit({
      action: "lead.stage_synced_from_fresha",
      organizationId,
      resourceType: "crm_lead",
      bypassedRls: true,
      requestId,
      metadata: { movidos: resultado.movidos, leads: resultado.leads, separados: separacao.movidos, chamadas: chamadas.enviadas },
    });
  }
  return ok({ ...resultado, separacao, chamadas }, { requestId });
}

export const GET = handle;
export const POST = handle;
