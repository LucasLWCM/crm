/** "Recomeçar teste" apaga de verdade: o que se mede aqui é quem NÃO pode ser apagado. */
import type pg from "pg";
import { describe, expect, it } from "vitest";

import { conversaDeTeste, recomecarTeste } from "./recomecar-teste";

const ORG = "org-a";
const EM_TESTE = { ai_gate: "allowlist", ai_gate_mode: "pre_go_live", ai_test_phone_numbers: ["+5567999990001"] };

function banco({ telefone = "+5567999990001", metadata = EM_TESTE as unknown, respondendo = false, falha = "" } = {}) {
  const sqls: string[] = [];
  const query = async (sql: string, args: unknown[] = []) => {
    sqls.push(sql.trim());
    if (falha && sql.includes(falha)) throw Object.assign(new Error("vínculo"), { code: "23503" });
    if (sql.includes("from conversations c")) {
      return { rows: args[1] === ORG ? [{ contact_id: "contato", telefone, metadata }] : [] };
    }
    if (sql.includes("from job_queue")) return { rows: respondendo ? [{ um: 1 }] : [] };
    return { rows: [], rowCount: 1 };
  };
  const pool = { query, connect: async () => ({ query, release: () => {} }) } as unknown as pg.Pool;
  return { pool, sqls, apagou: () => sqls.some((s) => s.startsWith("delete")) };
}

describe("recomeçar teste", () => {
  it("apaga a conversa, o cartão e o contato do número de teste, numa transação", async () => {
    const b = banco();
    expect(await recomecarTeste(b.pool, ORG, "conversa")).toEqual({ ok: true, contactId: "contato" });
    const apagadas = b.sqls.filter((s) => s.startsWith("delete")).map((s) => s.split(" ")[2]);
    expect(apagadas.slice(-3)).toEqual(["conversations", "crm_leads", "contacts"]);
    expect(b.sqls).toContain("begin");
    expect(b.sqls.at(-1)).toBe("commit");
  });

  it.each([
    ["número fora da lista", { telefone: "+5567999990000" }],
    ["canal aberto ao público", { metadata: { ...EM_TESTE, ai_gate_mode: undefined, ai_gate: "open" } }],
    ["canal sem configuração", { metadata: null }],
  ])("não apaga: %s", async (_nome, cenario) => {
    const b = banco(cenario);
    expect(await conversaDeTeste(b.pool, ORG, "conversa")).toBeNull();
    expect(await recomecarTeste(b.pool, ORG, "conversa")).toEqual({ ok: false, motivo: "nao_e_teste" });
    expect(b.apagou()).toBe(false);
  });

  it("não apaga conversa de outra organização", async () => {
    const b = banco();
    expect(await recomecarTeste(b.pool, "org-b", "conversa")).toEqual({ ok: false, motivo: "nao_e_teste" });
    expect(b.apagou()).toBe(false);
  });

  it("espera a resposta em andamento terminar", async () => {
    const b = banco({ respondendo: true });
    expect(await recomecarTeste(b.pool, ORG, "conversa")).toEqual({ ok: false, motivo: "respondendo" });
    expect(b.apagou()).toBe(false);
  });

  it("desfaz tudo se um vínculo impedir", async () => {
    const b = banco({ falha: "delete from contacts" });
    expect(await recomecarTeste(b.pool, ORG, "conversa")).toEqual({ ok: false, motivo: "vinculo" });
    expect(b.sqls.at(-1)).toBe("rollback");
  });
});
