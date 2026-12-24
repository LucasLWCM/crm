/**
 * GET/POST /api/v1/cron/fresha-funil — move os cartões do funil pelo que está na agenda da Fresha.
 * De 5 em 5 minutos no `docker/scheduler/entrypoint.sh`. Auth: Bearer `INTERNAL_CRON_SECRET`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { sincronizarFunilPelaAgenda } from "@/lib/fresha/funil-pela-agenda";
import { resolverOrganizacaoPadraoFresha } from "@/lib/fresha/sync-catalogo";
import { idsDeOrgsParadas } from "@/lib/organizacao/operante";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) return fail("unauthorized", "Unauthorized", 401, { requestId });

  const organizationId = await resolverOrganizacaoPadraoFresha();
  if (!organizationId) return ok({ ok: true, negocios: 0, movidos: [], falhas: 0 }, { requestId });

  const admin = createAdminClient();
  if ((await idsDeOrgsParadas(admin)).includes(organizationId)) {
    return ok({ ok: true, negocios: 0, movidos: [], falhas: 0 }, { requestId });
  }

  const resultado = await sincronizarFunilPelaAgenda(admin, organizationId, requestId);
  if (!resultado.ok) {
    return fail("internal_error", resultado.erro ?? "Falha ao ler a agenda da Fresha.", 502, { requestId });
  }
  if (resultado.movidos.length > 0) {
    await audit({
      action: "lead.stage_synced_from_fresha",
      organizationId,
      resourceType: "crm_lead",
      bypassedRls: true,
      requestId,
      metadata: { movidos: resultado.movidos },
    });
  }
  return ok(resultado, { requestId });
}

export const GET = handle;
export const POST = handle;
