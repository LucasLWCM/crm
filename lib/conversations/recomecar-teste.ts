/**
 * "Recomeçar teste": apaga o contato de teste com conversa, cartão e memória da IA, para o próximo
 * "oi" chegar como cliente nova. É exclusão definitiva, por isso só vale com o canal em pré-go-live
 * e para número da lista de teste; com o canal aberto, ninguém é apagável por aqui.
 */
import type pg from "pg";

import { lerNumerosDeTeste, numeroPodeTestar, preGoLiveAtivo } from "@/lib/ai/elegibilidade/pre-go-live";

type Consulta = Pick<pg.Pool, "query">;

export type ResultadoDoRecomeco =
  | { ok: true; contactId: string }
  | { ok: false; motivo: "nao_e_teste" | "respondendo" | "vinculo" };

/** O contato da conversa, se ela for de um número de teste. `null` em qualquer outro caso. */
export async function conversaDeTeste(db: Consulta, orgId: string, conversationId: string): Promise<string | null> {
  const { rows } = await db.query<{ contact_id: string; telefone: string | null; metadata: unknown }>(
    `select c.contact_id, k.phone_number as telefone, s.metadata
       from conversations c
       join contacts k on k.id = c.contact_id and k.organization_id = c.organization_id
       join channel_sessions s on s.id = c.channel_session_id and s.organization_id = c.organization_id
      where c.id = $1 and c.organization_id = $2 and not coalesce(c.is_group, false)`,
    [conversationId, orgId],
  );
  const c = rows[0];
  return c && preGoLiveAtivo(c.metadata) && numeroPodeTestar(c.telefone, lerNumerosDeTeste(c.metadata))
    ? c.contact_id
    : null;
}

export async function recomecarTeste(pool: pg.Pool, orgId: string, conversationId: string): Promise<ResultadoDoRecomeco> {
  const contactId = await conversaDeTeste(pool, orgId, conversationId);
  if (!contactId) return { ok: false, motivo: "nao_e_teste" };

  const alvo = [contactId, orgId];
  const { rows } = await pool.query(
    `select 1 as um from job_queue where contact_id = $1 and organization_id = $2 and status = 'running' limit 1`,
    alvo,
  );
  if (rows.length > 0) return { ok: false, motivo: "respondendo" };

  const c = await pool.connect();
  try {
    await c.query("begin");
    // As três primeiras não têm vínculo em cascata; o resto (mensagens, memória, fila) sai com os donos.
    await c.query(`delete from agent_turn_traces where contact_id = $1 and organization_id = $2`, alvo);
    await c.query(
      `delete from ai_router_decisions where organization_id = $2
         and conversation_id in (select id from conversations where contact_id = $1 and organization_id = $2)`,
      alvo,
    );
    await c.query(`delete from golden_candidates where lead_id = $1 and organization_id = $2`, alvo);
    await c.query(`delete from conversations where contact_id = $1 and organization_id = $2`, alvo);
    await c.query(`delete from crm_leads where contact_id = $1 and organization_id = $2`, alvo);
    await c.query(`delete from contacts where id = $1 and organization_id = $2`, alvo);
    await c.query("commit");
    return { ok: true, contactId };
  } catch (e) {
    await c.query("rollback");
    if ((e as { code?: string }).code === "23503") return { ok: false, motivo: "vinculo" };
    throw e;
  } finally {
    c.release();
  }
}
