/**
 * GET/POST /api/v1/cron/confirmacao-de-horario — pede a confirmação de presença de quem tem horário com
 * a Shirley, a Maju ou a Ana, cada uma pelo WhatsApp certo, e cancela quem ficou em silêncio. A régua está em `lib/fresha/confirmacao-de-horario.ts`.
 *
 * De minuto em minuto: a rodada dura até 50 s e espera, dentro dela, o intervalo sorteado entre uma
 * mensagem e outra. Só age com `LEMBRETE_DE_HORARIO=ligado`: sem isso, nenhuma cliente recebe nada.
 * Auth: Bearer `INTERNAL_CRON_SECRET`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { env } from "@/lib/env";
import { REF_DA_FALHA_DA_CONFIRMACAO, rodarConfirmacoes } from "@/lib/fresha/confirmacao-de-horario";
import { portasReais } from "@/lib/fresha/confirmacao-de-horario-portas";
import { canaisDeAtendimento } from "@/lib/fresha/numero-do-salao";
import { resolverOrganizacaoPadraoFresha } from "@/lib/fresha/sync-catalogo";
import { logger } from "@/lib/logger";
import { idsDeOrgsParadas } from "@/lib/organizacao/operante";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const NADA = { lembretes: 0, curtidas: 0, avisos: 0, cancelados: 0, para_equipe: 0 };

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) return fail("unauthorized", "Unauthorized", 401, { requestId });
  if (env.LEMBRETE_DE_HORARIO !== "ligado" || !env.FRESHA_API_BASE_URL || !env.FRESHA_API_KEY) {
    return ok(NADA, { requestId });
  }

  const organizationId = await resolverOrganizacaoPadraoFresha();
  const admin = createAdminClient();
  if (!organizationId || (await idsDeOrgsParadas(admin)).includes(organizationId)) return ok(NADA, { requestId });

  try {
    // Um WhatsApp não espera o outro: o intervalo entre mensagens é de cada número.
    const numeros = [...new Set((await canaisDeAtendimento(admin as never, organizationId)).map((c) => c.numero))];
    const rodadas = await Promise.allSettled(
      numeros.map((n) => rodarConfirmacoes(portasReais(admin as never, organizationId, n))),
    );
    const feito = { ...NADA };
    for (const r of rodadas) {
      if (r.status === "fulfilled") for (const k of Object.keys(feito) as (keyof typeof feito)[]) feito[k] += r.value[k];
    }
    if (Object.values(feito).some((n) => n > 0)) {
      await audit({
        action: "agenda.confirmacao_de_horario_run",
        organizationId,
        resourceType: "confirmacoes_de_horario",
        bypassedRls: true,
        requestId,
        metadata: { ...feito },
      });
    }
    const falhou = rodadas.find((r) => r.status === "rejected");
    if (falhou) throw falhou.reason;
    return ok(feito, { requestId });
  } catch (err) {
    logger.error("[confirmacao-de-horario] rodada interrompida", {
      organization_id: organizationId,
      error: err instanceof Error ? err.message : String(err),
    });
    // Um aviso por episódio: a rotina tenta de novo a cada minuto.
    const { data: aberto } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("ref_kind", REF_DA_FALHA_DA_CONFIRMACAO)
      .eq("status", "open")
      .limit(1);
    if (aberto?.length === 0) {
      await admin.from("agent_inbox_items").insert({
        organization_id: organizationId,
        kind: "other",
        severity: "critical",
        title: "Os lembretes de horário pararam",
        body: "A rotina não conseguiu ler a agenda ou gravar o andamento. Nenhum horário é cancelado enquanto isso. Se continuar, a sessão da Fresha pode ter expirado: avise quem cuida do sistema.",
        ref_kind: REF_DA_FALHA_DA_CONFIRMACAO,
      });
    }
    return fail("internal_error", "A rodada de confirmação foi interrompida.", 502, { requestId });
  }
}

export const GET = handle;
export const POST = handle;
