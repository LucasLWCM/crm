/**
 * GET/POST /api/v1/cron/fresha-sync — sincronização diária automática de
 * procedimentos, preços, durações e profissionais da Fresha → Conhecimento (RAG).
 *
 * Agendado no `docker/scheduler/entrypoint.sh` (08:00 UTC = 05:00 Brasília / 04:00 MS).
 * Auth: Bearer `INTERNAL_CRON_SECRET` | `INTERNAL_SECRET`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { autorizaCron } from "@/lib/auth/cron-auth";
import {
  resolverOrganizacaoPadraoFresha,
  sincronizarCatalogoFresha,
} from "@/lib/fresha/sync-catalogo";

export const dynamic = "force-dynamic";

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) {
    return fail("unauthorized", "Unauthorized", 401, { requestId });
  }

  const orgId = await resolverOrganizacaoPadraoFresha();
  if (!orgId) {
    return fail("not_found", "Nenhuma organização ativa encontrada para sincronizar o Fresha.", 404, {
      requestId,
    });
  }

  const resultado = await sincronizarCatalogoFresha(orgId);
  if (!resultado.ok) {
    if (resultado.status === "nao_configurado") {
      return ok(resultado, { status: 200, requestId });
    }
    const httpStatus = resultado.status === "sessao_fresha_expirada" ? 503 : 502;
    return fail(
      resultado.status,
      resultado.erro ?? "Falha na sincronização com a Fresha.",
      httpStatus,
      { requestId },
    );
  }

  return ok(resultado, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
