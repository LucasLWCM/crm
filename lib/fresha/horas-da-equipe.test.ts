import { describe, expect, it, vi } from "vitest";

import { horasDaEquipe, horasNoTexto } from "./horas-da-equipe";

describe("horas que a equipe escreveu", () => {
  it.each([
    ["No sábado do dia 26/12 eu tenho horário às 14h30, posso reservar para você?", ["14:30"]],
    ["tenho 9h ou 10:30", ["09:00", "10:30"]],
    ["pode ser às 15?", ["15:00"]],
    ["as 14 horas ou 16hs", ["14:00", "16:00"]],
    ["consigo às 2h30 da tarde", ["14:30"]],
    ["14 h 30", ["14:30"]],
    ["dia 26/12, R$ 250,00, 30 minutos, às 26/12", []],
    ["25h ou 14h75", []],
  ])("%s", (texto, horas) => expect(horasNoTexto(texto)).toEqual(horas));

  function banco(resposta: { data: unknown; error: unknown }) {
    const filtros: unknown[][] = [];
    const q: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => ok(resposta) };
    for (const m of ["select", "eq", "in", "gte", "order", "limit"]) q[m] = (...a: unknown[]) => (filtros.push([m, ...a]), q);
    return { filtros, db: { from: vi.fn(() => q) } as never };
  }

  it("lê só o que uma pessoa mandou, nesta conversa e nesta organização", async () => {
    const { db, filtros } = banco({ data: [{ body: "às 14h30" }, { body: null }, { body: "14h30 ou 16h" }], error: null });
    expect(await horasDaEquipe(db, "org", "conv")).toEqual(["14:30", "16:00"]);
    expect(filtros).toContainEqual(["eq", "organization_id", "org"]);
    expect(filtros).toContainEqual(["eq", "conversation_id", "conv"]);
    expect(filtros).toContainEqual(["eq", "direction", "outbound"]);
    expect(filtros).toContainEqual(["in", "sent_via", ["user", "external_device"]]);
  });

  it("falha de leitura não libera nada", async () => {
    expect(await horasDaEquipe(banco({ data: null, error: { message: "x" } }).db, "org", "conv")).toEqual([]);
  });
});
