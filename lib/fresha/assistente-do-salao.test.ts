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

  it("corte infantil: no número da Shirley, menor de 8 anos vai para a equipe, sem recusa", () => {
    expect(daShirley).toMatch(/Menor de 8 anos:[^\n]*request_human_handoff[^\n]*Normalmente a Shirley não corta nessa idade/);
    expect(daShirley).toMatch(/## 7[\s\S]*criança menor de 8 anos/);
    expect(daShirley).not.toMatch(/Maju[^\n]*criança|criança[^\n]*Maju/i);
  });

  it("corte infantil: no salão é com a Maju, em qualquer idade, e não vai para a equipe", () => {
    const texto = promptDoSalao(daShirley);
    expect(texto).toMatch(/Corte infantil:[^\n]*todas as idades[^\n]*Maju/);
    expect(texto).not.toMatch(/Atendemos criança a partir de 8|Criança só a partir de 8|Menor de 8 anos:|corte para criança menor/i);
    // A base de conhecimento é lida pelas duas: não pode dizer que o salão recusa.
    expect(script).not.toMatch(/Menores de 8 anos ela não atende/);
  });

  it("texto de origem mudou: para, em vez de sair pela metade", () => {
    expect(() => promptDoSalao(daShirley.replace("ESCOPO EXCLUSIVO", "ESCOPO"))).toThrow(/Trecho não encontrado/);
  });
});
