import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { promptDoSalao } from "./assistente-do-salao";
import { pedidoDeAvaliacao } from "./pesquisa-de-satisfacao";

const script = readFileSync("scripts/seed-atemporal-ia.ts", "utf8");
const daShirley = script.split("const SYSTEM_PROMPT_ATEMPORAL = `")[1]!.split("`;")[0]!
  .replace('${pedidoDeAvaliacao("shirley")}', () => pedidoDeAvaliacao("shirley"));

describe("assistente do salão", () => {
  it("sai inteira do texto da Shirley, com as regras trocadas", () => {
    const texto = promptDoSalao(daShirley);
    expect(texto).toMatch(/assistente virtual do Atemporal Salon/);
    expect(texto).not.toMatch(/virtual da Shirley/);
    expect(texto.split("Aqui no espaço temos a Shirley e a Maju. Você tem preferência por alguma delas?")).toHaveLength(3);
    expect(texto).toMatch(/penteado é a partir de R\$ 250/);
  });

  it("sem preferência: só no salão ela segue com quem atendeu por último", () => {
    expect(promptDoSalao(daShirley)).toMatch(/não tem preferência[^\n]*\*\*sem_preferencia\*\*/);
    expect(daShirley).not.toContain("sem_preferencia");
  });

  it("acompanhante: vai o pedido aprovado, numa mensagem só, e a taxa não existe mais", () => {
    const pedido = script.split("const PEDIDO_SOBRE_ACOMPANHANTES = `")[1]!.split("`;")[0]!;
    expect(pedido.length).toBeLessThanOrEqual(260);
    expect(pedido).not.toMatch(/\n\n|taxa|R\$/);
    expect(promptDoSalao(daShirley)).toContain('"${PEDIDO_SOBRE_ACOMPANHANTES}"');
    expect(script).not.toMatch(/R\$ 50,00/);
  });

  it("elogio: o pedido de avaliação é o aprovado, com o link de cada número", () => {
    expect(daShirley).toContain(pedidoDeAvaliacao("shirley"));
    const doSalao = promptDoSalao(daShirley);
    expect(doSalao).toContain(pedidoDeAvaliacao("salao"));
    expect(doSalao).not.toContain("CVNFa5Pu-tq8EBM");
    for (const parte of pedidoDeAvaliacao("salao").split("\n\n")) expect(parte.length).toBeLessThanOrEqual(260);
    // O pedido antigo, sem as 5 estrelas, não pode voltar pela base de conhecimento nem pela resposta pronta.
    expect(script).not.toContain("g.page");
  });

  it("pediu mais tarde: a distância mínima vale nos dois números", () => {
    for (const texto of [daShirley, promptDoSalao(daShirley)]) {
      expect(texto).toMatch(/pediu mais tarde ou outro horário no mesmo dia[^\n]*1h30 depois[^\n]*1 hora depois/);
    }
  });

  it("texto de origem mudou: para, em vez de sair pela metade", () => {
    expect(() => promptDoSalao(daShirley.replace("ESCOPO EXCLUSIVO", "ESCOPO"))).toThrow(/Trecho não encontrado/);
  });
});
