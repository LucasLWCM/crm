import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { promptDoSalao } from "./assistente-do-salao";

const script = readFileSync("scripts/seed-atemporal-ia.ts", "utf8");
const daShirley = script.split("const SYSTEM_PROMPT_ATEMPORAL = `")[1]!.split("`;")[0]!;

describe("assistente do salão", () => {
  it("sai inteira do texto da Shirley, com as regras trocadas", () => {
    const texto = promptDoSalao(daShirley);
    expect(texto).toMatch(/assistente virtual do Atemporal Salon/);
    expect(texto).not.toMatch(/virtual da Shirley/);
    expect(texto).toMatch(/preferência entre a Shirley e a Maju/);
    expect(texto).toMatch(/penteado é a partir de R\$ 250/);
  });

  it("texto de origem mudou: para, em vez de sair pela metade", () => {
    expect(() => promptDoSalao(daShirley.replace("ESCOPO EXCLUSIVO", "ESCOPO"))).toThrow(/Trecho não encontrado/);
  });
});
