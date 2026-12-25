/**
 * GET /api/v1/tempo-real/mudancas?tabelas=messages,conversations&desde=<ISO>
 *
 * O que mudou desde um instante, para o modo `TEMPO_REAL_MODO=consulta`. Client com a sessão do
 * usuário: a RLS de SELECT decide o que cada um vê, a mesma que o `postgres_changes` avaliava.
 * Sem `desde`, devolve só o relógio do servidor — é o ponto de partida de quem acabou de abrir a tela.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { TABELAS_CONSULTAVEIS, ehTabelaConsultavel, type TabelaConsultavel } from "@/lib/realtime/tabelas-consultaveis";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Mais que isto num intervalo de segundos é importação: a tela recarrega em vez de aplicar linha a linha. */
const TETO_POR_TABELA = 100;

const consulta = z.object({
  desde: z.iso.datetime({ offset: true }).optional(),
  tabelas: z
    .string()
    .max(400)
    .transform((s) => [...new Set(s.split(","))])
    .pipe(z.array(z.custom<TabelaConsultavel>((t) => typeof t === "string" && ehTabelaConsultavel(t))).min(1)),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "tempo_real" });
  if (!authz.ok) return authz.response;

  const lida = consulta.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!lida.success) return fail("validation_failed", "Parâmetros inválidos.", 422, { requestId });

  const headers = { "cache-control": "no-store, max-age=0" };
  const ate = new Date().toISOString();
  const { desde, tabelas } = lida.data;
  if (!desde) return ok({ ate, mudancas: [], excedeu: false }, { requestId, headers });

  const supabase = await createClient();
  const lidas = await Promise.all(
    tabelas.map(async (tabela) => {
      const coluna = TABELAS_CONSULTAVEIS[tabela];
      const { data, error } = await supabase
        .from(tabela)
        .select("*")
        .eq("organization_id", authz.org.orgId)
        .gt(coluna, desde)
        .order(coluna, { ascending: true })
        .limit(TETO_POR_TABELA);
      return { tabela, linhas: data ?? [], error };
    }),
  );
  if (lidas.some((l) => l.error)) {
    return fail("internal_error", "Não foi possível ler as mudanças.", 500, { requestId });
  }
  return ok(
    {
      ate,
      mudancas: lidas.flatMap(({ tabela, linhas }) => linhas.map((linha) => ({ tabela, linha }))),
      excedeu: lidas.some((l) => l.linhas.length >= TETO_POR_TABELA),
    },
    { requestId, headers },
  );
}
