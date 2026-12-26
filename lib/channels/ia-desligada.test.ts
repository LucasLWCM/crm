import { describe, expect, it } from "vitest";

import { estadoDaIa } from "./ia-desligada";

describe("estado da assistente no número", () => {
  it("sem marca: ligada", () => {
    for (const m of [null, undefined, "x", {}, { ia_desligada_em: null }]) expect(estadoDaIa(m)).toEqual({ desligadaEm: null, religadaEm: null });
  });

  it("lê quando foi desligada e religada", () => {
    expect(estadoDaIa({ ia_desligada_em: "2026-12-26T12:00:00Z" }).desligadaEm).toEqual(new Date("2026-12-26T12:00:00Z"));
    expect(estadoDaIa({ ia_religada_em: "2026-12-26T15:00:00.123456+00:00" })).toEqual({ desligadaEm: null, religadaEm: new Date("2026-12-26T15:00:00.123Z") });
  });

  it("marca de desligada com valor estranho continua desligada: na dúvida a assistente não fala", () => {
    expect(estadoDaIa({ ia_desligada_em: "ontem" }).desligadaEm).not.toBeNull();
  });
});
