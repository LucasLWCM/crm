/**
 * GET diz se a conversa é de um número de teste (a tela só mostra o botão nesse caso).
 * POST apaga o contato de teste. Regra em `lib/conversations/recomecar-teste.ts`. Papel: manager.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { conversaDeTeste, recomecarTeste } from "@/lib/conversations/recomecar-teste";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

const RECUSAS = {
  nao_e_teste: "Só dá para recomeçar a conversa de um número de teste.",
  respondendo: "A IA está respondendo agora. Espere terminar e tente de novo.",
  vinculo: "Não foi possível apagar: há um registro ligado a este contato, como um compromisso na agenda do CRM.",
} as const;

export async function GET(_req: NextRequest, { params }: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) return ok({ disponivel: false }, { requestId });
  return ok({ disponivel: (await conversaDeTeste(getRequestPool(), authz.org.orgId, id.data)) !== null }, { requestId });
}

export async function POST(_req: NextRequest, { params }: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;
  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) return fail("not_found", traduzir("Conversa não encontrada.", user.idioma), 404, { requestId });

  const r = await recomecarTeste(getRequestPool(), org.orgId, id.data);
  if (!r.ok) return fail("state_conflict", traduzir(RECUSAS[r.motivo], user.idioma), 409, { requestId });

  void audit({
    action: "conversation.test_restarted",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "conversation",
    resourceId: id.data,
    requestId,
    metadata: { contact_id: r.contactId },
  });
  return ok({ recomecada: true }, { requestId });
}
