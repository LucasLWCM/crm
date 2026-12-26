/**
 * GET/POST /api/v1/cron/etiqueta-de-espera — põe a etiqueta "Atendente", no WhatsApp Business, em
 * quem a assistente passou para a equipe, e devolve ao automático quando alguém a tira. Põe também a
 * "Lead" em quem ela agendou. As réguas estão em `lib/escalacao/etiqueta-de-{espera,lead}.ts`.
 *
 * De minuto em minuto, mas sem ninguém esperando ela só lê o banco. Só age com `ETIQUETA_DE_ESPERA=ligado`.
 * Auth: Bearer `INTERNAL_CRON_SECRET`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { env } from "@/lib/env";
import { rodarEtiquetaDeEspera } from "@/lib/escalacao/etiqueta-de-espera";
import { canaisComEtiqueta, portasDaEtiqueta, portasDoLead } from "@/lib/escalacao/etiqueta-de-espera-portas";
import { rodarEtiquetaDeLead } from "@/lib/escalacao/etiqueta-de-lead";
import { resolverOrganizacaoPadraoFresha } from "@/lib/fresha/sync-catalogo";
import { logger } from "@/lib/logger";
import { idsDeOrgsParadas } from "@/lib/organizacao/operante";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const NADA = { postas: 0, tiradas: 0, devolvidas: 0, leads: 0, falhas: 0 };

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) return fail("unauthorized", "Unauthorized", 401, { requestId });
  if (env.ETIQUETA_DE_ESPERA !== "ligado") return ok(NADA, { requestId });

  const organizationId = await resolverOrganizacaoPadraoFresha();
  const admin = createAdminClient();
  if (!organizationId || (await idsDeOrgsParadas(admin)).includes(organizationId)) return ok(NADA, { requestId });

  try {
    const canais = await canaisComEtiqueta(admin as never, organizationId);
    const rodadas = await Promise.allSettled(
      canais.map(async (c) => {
        // Uma depois da outra: as duas gravam a lista inteira de etiquetas da conversa.
        const espera = await rodarEtiquetaDeEspera(portasDaEtiqueta(admin as never, organizationId, c, requestId));
        const lead = await rodarEtiquetaDeLead(portasDoLead(admin as never, organizationId, c, requestId));
        return { ...espera, leads: lead.leads, falhas: espera.falhas + lead.falhas };
      }),
    );
    const feito = { ...NADA };
    for (const r of rodadas) {
      if (r.status === "fulfilled") for (const k of Object.keys(feito) as (keyof typeof feito)[]) feito[k] += r.value[k];
    }
    if (feito.postas + feito.tiradas + feito.devolvidas + feito.leads > 0) {
      await audit({
        action: "escalacao.etiqueta_de_espera_run",
        organizationId,
        resourceType: "conversation",
        bypassedRls: true,
        requestId,
        metadata: { ...feito },
      });
    }
    const falhou = rodadas.find((r) => r.status === "rejected");
    if (falhou) throw falhou.reason;
    return ok(feito, { requestId });
  } catch (err) {
    logger.error("[etiqueta-de-espera] rodada interrompida", {
      organization_id: organizationId,
      error: err instanceof Error ? err.message : String(err),
    });
    return fail("internal_error", "A rodada da etiqueta de espera foi interrompida.", 502, { requestId });
  }
}

export const GET = handle;
export const POST = handle;
