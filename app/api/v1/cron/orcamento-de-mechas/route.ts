/**
 * GET/POST /api/v1/cron/orcamento-de-mechas — pergunta à equipe, às 9h e às 18h, o orçamento de quem fez
 * teste de mechas, e manda à cliente depois do "sim". A régua está em `lib/fresha/orcamento-de-mechas.ts`.
 *
 * O mesmo número manda ordens sobre a agenda da Shirley (`lib/fresha/ordens-do-gerente.ts`). As ordens rodam
 * antes, na mesma rodada: são elas que dizem quais mensagens sobram para os orçamentos. Se falharem, os
 * orçamentos esperam a próxima, para um "sim" nunca valer para a conversa errada.
 *
 * Por último saem os avisos: quem foi para atendente e o horário que a rotina não resolveu
 * (`lib/fresha/avisos-da-gerencia.ts`).
 *
 * De minuto em minuto. Só age com `ORCAMENTO_DE_MECHAS_PARA`, o WhatsApp da gerência.
 * Auth: Bearer `INTERNAL_CRON_SECRET`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { env } from "@/lib/env";
import { resolverOrganizacaoPadraoFresha } from "@/lib/fresha/sync-catalogo";
import { rodarAvisos } from "@/lib/fresha/avisos-da-gerencia";
import { portasDosAvisos } from "@/lib/fresha/avisos-da-gerencia-portas";
import { rodarOrdens } from "@/lib/fresha/ordens-do-gerente";
import { portasDasOrdens } from "@/lib/fresha/ordens-do-gerente-portas";
import { rodarOrcamentos } from "@/lib/fresha/orcamento-de-mechas";
import { portasDoOrcamento } from "@/lib/fresha/orcamento-de-mechas-portas";
import { logger } from "@/lib/logger";
import { idsDeOrgsParadas } from "@/lib/organizacao/operante";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const NADA = { cobrancas: 0, enviados: 0, falhas: 0 };

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) return fail("unauthorized", "Unauthorized", 401, { requestId });
  const telefone = env.ORCAMENTO_DE_MECHAS_PARA.trim();
  if (!telefone || !env.FRESHA_API_BASE_URL || !env.FRESHA_API_KEY) return ok(NADA, { requestId });

  const organizationId = await resolverOrganizacaoPadraoFresha();
  const admin = createAdminClient();
  if (!organizationId || (await idsDeOrgsParadas(admin)).includes(organizationId)) return ok(NADA, { requestId });

  try {
    const ordens = await rodarOrdens(portasDasOrdens(admin as never, organizationId, telefone, requestId));
    if (ordens.ordens + ordens.clientes + ordens.falhas > 0) {
      await audit({
        action: "agenda.ordens_do_gerente_run",
        organizationId,
        resourceType: "ordens_do_gerente",
        bypassedRls: true,
        requestId,
        metadata: { ...ordens },
      });
    }
    const feito = await rodarOrcamentos(portasDoOrcamento(admin as never, organizationId, telefone));
    if (feito.cobrancas + feito.enviados + feito.falhas > 0) {
      await audit({
        action: "agenda.orcamento_de_mechas_run",
        organizationId,
        resourceType: "orcamentos_de_mechas",
        bypassedRls: true,
        requestId,
        metadata: { ...feito },
      });
    }
    const avisos = await rodarAvisos(portasDosAvisos(admin as never, organizationId, telefone));
    if (avisos.avisos + avisos.falhas > 0) {
      await audit({
        action: "agenda.avisos_da_gerencia_run",
        organizationId,
        resourceType: "passagens_de_atendimento",
        bypassedRls: true,
        requestId,
        metadata: { ...avisos },
      });
    }
    return ok(feito, { requestId });
  } catch (err) {
    logger.error("[orcamento-de-mechas] rodada interrompida", {
      organization_id: organizationId,
      error: err instanceof Error ? err.message : String(err),
    });
    return fail("internal_error", "A rodada da gerência foi interrompida.", 502, { requestId });
  }
}

export const GET = handle;
export const POST = handle;
