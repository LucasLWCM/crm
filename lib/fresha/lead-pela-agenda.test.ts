import { describe, expect, it } from "vitest";

import { marcarLeadsDaAgenda, type ConversaDaCliente } from "./lead-pela-agenda";

const visita = (cliente: string | null, criado_em: string | null) => ({ cliente, criado_em });

function mundo(conversas: Record<string, ConversaDaCliente[]>) {
  const marcadas: string[] = [];
  const consultas: string[] = [];
  return {
    marcadas,
    consultas,
    rodar: (visitas: ReturnType<typeof visita>[]) =>
      marcarLeadsDaAgenda(visitas, {
        conversas: async (cliente) => {
          consultas.push(cliente);
          if (cliente === "erro") throw new Error("banco fora");
          return conversas[cliente] ?? [];
        },
        marcar: async (id, criadoEm) => {
          marcadas.push(`${id} ${criadoEm}`);
          return true;
        },
        aoFalhar: () => undefined,
      }),
  };
}

describe("lead pela agenda", () => {
  it("agendamento novo da equipe marca a conversa mais recente da cliente", async () => {
    const m = mundo({ a: [{ id: "recente", visto: null }, { id: "antiga", visto: null }] });
    expect(await m.rodar([visita("a", "2026-12-26T14:00:00Z")])).toEqual({ marcadas: 1, falhas: 0 });
    expect(m.marcadas).toEqual(["recente 2026-12-26T14:00:00Z"]);
  });

  it("agendamento que não é novo nem consulta o banco", async () => {
    const m = mundo({ a: [{ id: "v", visto: null }] });
    expect(await m.rodar([visita("a", null), visita(null, "2026-12-26T14:00:00Z")])).toEqual({ marcadas: 0, falhas: 0 });
    expect(m.consultas).toEqual([]);
  });

  it("o mesmo agendamento não volta a marcar, nem o que a assistente já marcou, nem pelo outro número", async () => {
    const m = mundo({
      a: [{ id: "v", visto: "2026-12-26T14:00:00Z" }],
      // A assistente anota a hora com milésimos, um instante depois de a Fresha criar.
      b: [{ id: "outro-numero", visto: null }, { id: "w", visto: "2026-12-26T14:00:01.123Z" }],
    });
    await m.rodar([visita("a", "2026-12-26T14:00:00Z"), visita("b", "2026-12-26T14:00:01Z")]);
    expect(m.marcadas).toEqual([]);
  });

  it("um segundo agendamento, mais novo, marca de novo e uma vez só", async () => {
    const m = mundo({ a: [{ id: "v", visto: "2026-12-26T14:00:00Z" }] });
    await m.rodar([visita("a", "2026-12-26T14:00:00Z"), visita("a", "2026-12-26T16:00:00Z"), visita("a", "2026-12-26T15:00:00Z")]);
    expect(m.marcadas).toEqual(["v 2026-12-26T16:00:00Z"]);
  });

  it("cliente sem conversa fica de fora, e o erro de uma não segura as outras", async () => {
    const m = mundo({ a: [{ id: "v", visto: null }] });
    const novas = ["sem", "erro", "a"].map((c) => visita(c, "2026-12-26T14:00:00Z"));
    expect(await m.rodar(novas)).toEqual({ marcadas: 1, falhas: 1 });
  });
});
