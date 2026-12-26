/**
 * GET/POST /api/v1/cron/vaga-da-espera — quando vaga um horário que servia para alguém da lista de espera
 * da Fresha, oferece pelo WhatsApp, uma cliente por vez. A régua está em `lib/fresha/vaga-da-espera.ts`.
 *
 * De 5 em 5 minutos. Só age com `AVISO_DE_VAGA=ligado`: sem isso, nenhuma cliente recebe nada.
 * Auth: Bearer `INTERNAL_CRON_SECRET`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { env } from "@/lib/env";
import { resolverOrganizacaoPadraoFresha } from "@/lib/fresha/sync-catalogo";
import { rodarVagas } from "@/lib/fresha/vaga-da-espera";
import { portasDaVaga } from "@/lib/fresha/vaga-da-espera-portas";
import { logger } from "@/lib/logger";
import { idsDeOrgsParadas } from "@/lib/organizacao/operante";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const NADA = { vagas_abertas: 0, ofertas: 0, falhas: 0 };

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) return fail("unauthorized", "Unauthorized", 401, { requestId });
  if (env.AVISO_DE_VAGA !== "ligado" || !env.FRESHA_API_BASE_URL || !env.FRESHA_API_KEY) return ok(NADA, { requestId });

  const organizationId = await resolverOrganizacaoPadraoFresha();
  const admin = createAdminClient();
  if (!organizationId || (await idsDeOrgsParadas(admin)).includes(organizationId)) return ok(NADA, { requestId });

  try {
    const feito = await rodarVagas(portasDaVaga(admin as never, organizationId));
    if (feito.ofertas + feito.falhas > 0) {
      await audit({
        action: "agenda.vaga_da_espera_run",
        organizationId,
        resourceType: "vagas_da_espera",
        bypassedRls: true,
        requestId,
        metadata: { ...feito },
      });
    }
    return ok(feito, { requestId });
  } catch (err) {
    logger.error("[vaga-da-espera] rodada interrompida", {
      organization_id: organizationId,
      error: err instanceof Error ? err.message : String(err),
    });
    return fail("internal_error", "A rodada do aviso de vaga foi interrompida.", 502, { requestId });
  }
}

export const GET = handle;
export const POST = handle;
