/**
 * O botão da assistente no topo do CRM.
 *
 * GET   /api/v1/assistente                   → em que números ela atende e se está ligada em cada um
 * PATCH /api/v1/assistente {ligada, ids?}    → liga ou desliga; sem `ids`, em todos
 *
 * Desligar não mexe no WhatsApp: a equipe segue recebendo e respondendo. Religar põe as conversas do período na
 * fila da retomada (`fn_definir_ia_do_canal`), que começa aqui mesmo, depois da resposta, e segue no cron.
 * Quem atende vê o estado; quem muda é gerente ou administrador.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import { estadoDaIa } from "@/lib/channels/ia-desligada";
import { mudarIa } from "@/lib/channels/mudar-ia";
import { canaisDeAtendimento } from "@/lib/fresha/numero-do-salao";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export interface NumeroDaAssistente {
  id: string;
  nome: string;
  desligada_em: string | null;
}

async function numeros(organizationId: string): Promise<NumeroDaAssistente[]> {
  const admin = createAdminClient();
  const ids = (await canaisDeAtendimento(admin, organizationId)).map((c) => c.id);
  if (ids.length === 0) return [];
  const { data, error } = await admin
    .from("channel_sessions")
    .select("id, display_name, phone_number, metadata")
    .eq("organization_id", organizationId)
    .in("id", ids)
    .order("created_at");
  if (error) throw new Error(error.message);
  return (data ?? []).map((c) => ({
    id: c.id,
    nome: c.display_name?.trim() || c.phone_number || "WhatsApp",
    desligada_em: estadoDaIa(c.metadata).desligadaEm?.toISOString() ?? null,
  }));
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("agent", { requestId, resource: "channel_sessions", allowPlatformAdmin: "leitura" });
  if (!auth.ok) return auth.response;
  try {
    return ok(
      { numeros: await numeros(auth.org.orgId), pode_mudar: auth.user.is_platform_admin || roleAtLeast(auth.org.role, "manager") },
      { requestId },
    );
  } catch (err) {
    logger.error("[assistente] estado não lido", { organization_id: auth.org.orgId, error: err instanceof Error ? err.message : String(err) });
    return fail("internal_error", traduzir("Não consegui ver se a assistente está ligada.", auth.user.idioma), 500, { requestId });
  }
}

const mudancaSchema = z.object({ ligada: z.boolean(), ids: z.array(z.uuid()).min(1).max(20).optional() }).strict();

export async function PATCH(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const auth = await requireRole("manager", { requestId, resource: "channel_sessions", allowPlatformAdmin: true });
  if (!auth.ok) return auth.response;
  const t = (texto: string) => traduzir(texto, auth.user.idioma);
  const parsed = mudancaSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", t("Diga se a assistente deve ficar ligada ou desligada."), 422, { requestId });

  const organizationId = auth.org.orgId;
  const { ligada } = parsed.data;
  const admin = createAdminClient();
  let conversas = 0;
  try {
    const existentes = (await numeros(organizationId)).map((n) => n.id);
    const ids = [...new Set(parsed.data.ids ?? existentes)];
    if (ids.length === 0 || ids.some((id) => !existentes.includes(id))) {
      return fail("not_found", t("Este número não tem assistente."), 404, { requestId });
    }
    ({ conversas } = await mudarIa(admin as never, { organizationId, canais: ids, ligada, requestId, usuario: auth.user.id }));
  } catch (err) {
    logger.error("[assistente] estado não gravado", { organization_id: organizationId, error: err instanceof Error ? err.message : String(err) });
    return fail("internal_error", t("Não consegui mudar a assistente. Confira o botão e tente de novo."), 500, { requestId });
  }

  return ok({ numeros: await numeros(organizationId), conversas }, { requestId });
}
