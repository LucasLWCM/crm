import { describe, expect, it } from "vitest";

import { horaDeChamar, precisaChamar, textoDeChamar } from "./chamar-de-volta";

const cartao = (campos: Partial<Parameters<typeof precisaChamar>[0]> = {}) =>
  precisaChamar({ data: "2027-01-05", leitura: "m1", chamada: null, hoje: "2027-01-05", ...campos });

describe("chamar de volta quem disse que agenda depois", () => {
  it("chama no dia do cartão, nunca antes", () => {
    expect(cartao()).toBe(true);
    expect(cartao({ hoje: "2027-01-04" })).toBe(false);
    expect(cartao({ data: null })).toBe(false);
  });

  it("atraso de poucos dias ainda vale; muito atrasada não sai", () => {
    expect(cartao({ hoje: "2027-01-09" })).toBe(true);
    expect(cartao({ hoje: "2027-01-10" })).toBe(false);
  });

  it("uma mensagem por promessa; só chama de novo se ela conversou e prometeu outra vez", () => {
    expect(cartao({ chamada: { leitura: "m1" } })).toBe(false);
    expect(cartao({ chamada: { leitura: "m0" } })).toBe(true);
  });

  it.each([
    ["2027-01-05T13:00:00Z", true], // terça, 9h no salão
    ["2027-01-05T12:59:00Z", false],
    ["2027-01-05T22:00:00Z", false], // 18h
    ["2027-01-09T21:59:00Z", true], // sábado
    ["2027-01-10T15:00:00Z", false], // domingo
    ["2027-01-11T15:00:00Z", false], // segunda
  ])("%s: horário de chamar = %s", (instante, pode) => {
    expect(horaDeChamar(new Date(instante), "America/Campo_Grande")).toBe(pode);
  });

  it("escreve com o nome, o serviço e a época que ela falou", () => {
    expect(textoDeChamar("MARIA Souza", "corte", "esta_semana")).toBe(
      "Oi, Maria! Você tinha me falado que queria marcar seu corte esta semana 🤎 Quer que eu veja os horários?",
    );
    expect(textoDeChamar("Carlos", "corte", "este_mes")).toContain("marcar seu corte este mês 🤎");
    expect(textoDeChamar("Val", "mechas", "sem_data")).toContain("marcar suas mechas mais para frente 🤎");
  });

  it("nome que não é nome fica de fora", () => {
    for (const nome of ["", "🤍", "A.", "67 99999"]) {
      expect(textoDeChamar(nome, "outro", "sem_data")).toBe(
        "Oi! Você tinha me falado que queria marcar seu horário mais para frente 🤎 Quer que eu veja os horários?",
      );
    }
  });
});
