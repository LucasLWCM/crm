/**
 * GET  /api/v1/fresha/sync — status da última sincronização Fresha → Conhecimento
 * POST /api/v1/fresha/sync — dispara a sincronização imediatamente (manager+)
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { fail, ok } from "@/lib/api/wrappers";
import { sincronizarCatalogoFresha } from "@/lib/fresha/sync-catalogo";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "ai_knowledge",
    role: "viewer",
    scope: "config:read",
    tokenRole: "admin",
  });
  if (!authz.ok) return authz.response;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", authz.organizationId)
    .maybeSingle();

  if (error) {
    return fail("internal_error", "Erro ao ler status da sincronização Fresha.", 500, { requestId });
  }

  const settings =
    data?.settings && typeof data.settings === "object" && !Array.isArray(data.settings)
      ? (data.settings as Record<string, unknown>)
      : {};

  return ok(settings.fresha_sync ?? { status: "nunca_executado" }, { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "ai_knowledge",
    role: "manager",
    scope: "config:write",
    tokenRole: "admin",
  });
  if (!authz.ok) return authz.response;
  const teto = await tetoDeEscritaDoToken(authz, "ai_knowledge", requestId);
  if (teto) return teto;

  const resultado = await sincronizarCatalogoFresha(authz.organizationId);
  if (!resultado.ok) {
    const status = resultado.status === "sessao_fresha_expirada" ? 503 : 502;
    return fail(resultado.status, resultado.erro ?? "Falha na sincronização com a Fresha.", status, {
      requestId,
    });
  }

  return ok(resultado, { requestId });
}
