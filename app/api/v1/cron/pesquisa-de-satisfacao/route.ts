/**
 * GET/POST /api/v1/cron/pesquisa-de-satisfacao — a partir do meio-dia, pergunta a quem foi atendida ontem o
 * que achou, e cuida da resposta. A régua está em `lib/fresha/pesquisa-de-satisfacao.ts`.
 *
 * De minuto em minuto, para ler as respostas. Só age com `PESQUISA_DE_SATISFACAO=ligado`.
 * Auth: Bearer `INTERNAL_CRON_SECRET`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { env } from "@/lib/env";
import { resolverOrganizacaoPadraoFresha } from "@/lib/fresha/sync-catalogo";
import { rodarPesquisa } from "@/lib/fresha/pesquisa-de-satisfacao";
import { portasDaPesquisa } from "@/lib/fresha/pesquisa-de-satisfacao-portas";
import { logger } from "@/lib/logger";
import { idsDeOrgsParadas } from "@/lib/organizacao/operante";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const NADA = { enviadas: 0, elogios: 0, para_equipe: 0, falhas: 0 };

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) return fail("unauthorized", "Unauthorized", 401, { requestId });
  if (env.PESQUISA_DE_SATISFACAO !== "ligado" || !env.FRESHA_API_BASE_URL || !env.FRESHA_API_KEY) return ok(NADA, { requestId });

  const organizationId = await resolverOrganizacaoPadraoFresha();
  const admin = createAdminClient();
  if (!organizationId || (await idsDeOrgsParadas(admin)).includes(organizationId)) return ok(NADA, { requestId });

  try {
    const feito = await rodarPesquisa(portasDaPesquisa(admin as never, organizationId));
    if (Object.values(feito).some((n) => n > 0)) {
      await audit({
        action: "agenda.pesquisa_de_satisfacao_run",
        organizationId,
        resourceType: "pesquisas_de_satisfacao",
        bypassedRls: true,
        requestId,
        metadata: { ...feito },
      });
    }
    return ok(feito, { requestId });
  } catch (err) {
    logger.error("[pesquisa-de-satisfacao] rodada interrompida", {
      organization_id: organizationId,
      error: err instanceof Error ? err.message : String(err),
    });
    return fail("internal_error", "A rodada da pesquisa de satisfação foi interrompida.", 502, { requestId });
  }
}

export const GET = handle;
export const POST = handle;
