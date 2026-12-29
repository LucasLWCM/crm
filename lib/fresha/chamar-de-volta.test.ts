import { describe, expect, it } from "vitest";

import { horaDeChamar, jaPassouOIntervalo, precisaChamar, textoDeChamar } from "./chamar-de-volta";
import type { Chamada } from "./motivos-que-chamam";

const AGORA = new Date("2027-01-05T15:00:00Z");
const ha = (dias: number) => new Date(AGORA.getTime() - dias * 86_400_000).toISOString();
const chamada = (dias: number, campos: Partial<Chamada> = {}): Chamada => ({
  motivo: "parou",
  leitura: "m1",
  em: ha(dias),
  enviada: true,
  ...campos,
});
const precisa = (campos: Partial<Parameters<typeof precisaChamar>[0]>) =>
  precisaChamar({
    motivo: "depois",
    data: "2027-01-05",
    leitura: "m1",
    ultimaFala: ha(2),
    chamadas: [],
    hoje: "2027-01-05",
    agora: AGORA,
    ...campos,
  });

describe("vai agendar depois", () => {
  it("chama no dia do cartão, nunca antes, e com até 4 dias de atraso", () => {
    expect(precisa({})).toBe(true);
    expect(precisa({ data: "2027-01-06" })).toBe(false);
    expect(precisa({ data: null })).toBe(false);
    expect(precisa({ data: "2027-01-01" })).toBe(true);
    expect(precisa({ data: "2026-12-31" })).toBe(false);
  });

  it("uma mensagem por promessa; só chama de novo se ela conversou e prometeu outra vez", () => {
    expect(precisa({ chamadas: [chamada(3, { motivo: "depois" })] })).toBe(false);
    expect(precisa({ chamadas: [chamada(3, { motivo: "depois", leitura: "m0" })] })).toBe(true);
  });
});

describe("parou de responder", () => {
  const parou = (campos: Partial<Parameters<typeof precisaChamar>[0]>) => precisa({ motivo: "parou", data: null, ...campos });

  it("a primeira sai um dia depois da última fala; conversa muito velha fica quieta", () => {
    expect(parou({ ultimaFala: ha(0.5) })).toBe(false);
    expect(parou({ ultimaFala: ha(1.1) })).toBe(true);
    expect(parou({ ultimaFala: ha(15) })).toBe(false);
  });

  it("a segunda sai 4 dias depois da primeira, e não existe terceira", () => {
    expect(parou({ chamadas: [chamada(3)] })).toBe(false);
    expect(parou({ chamadas: [chamada(4.1)] })).toBe(true);
    expect(parou({ chamadas: [chamada(9), chamada(5)] })).toBe(false);
  });

  it("quando a leitura disse que não vale mais, não tenta de novo", () => {
    expect(parou({ chamadas: [chamada(5, { enviada: false })] })).toBe(false);
  });

  it("depois de 30 dias a conta recomeça", () => {
    expect(parou({ chamadas: [chamada(40), chamada(36)] })).toBe(true);
  });
});

it("só perguntou preço: uma mensagem, 3 dias depois, e nenhuma se já foi chamada no mês", () => {
  const preco = (campos: Partial<Parameters<typeof precisaChamar>[0]>) => precisa({ motivo: "preco", data: null, ...campos });
  expect(preco({ ultimaFala: ha(2.9) })).toBe(false);
  expect(preco({ ultimaFala: ha(3.1) })).toBe(true);
  expect(preco({ ultimaFala: ha(5), chamadas: [chamada(10)] })).toBe(false);
});

it.each([
  ["2027-01-05T13:00:00Z", true], // terça, 9h no salão
  ["2027-01-05T12:59:00Z", false],
  ["2026-12-30T15:00:00Z", false], // quarta, antes do início
  ["2027-01-02T15:00:00Z", false], // sábado do recesso
  ["2027-01-05T22:00:00Z", false], // 18h
  ["2027-01-09T21:59:00Z", true], // sábado
  ["2027-01-10T15:00:00Z", false], // domingo
  ["2027-01-11T15:00:00Z", false], // segunda
])("%s: horário de chamar = %s", (instante, pode) => {
  expect(horaDeChamar(new Date(instante), "America/Campo_Grande")).toBe(pode);
});

it("entre dois envios do mesmo WhatsApp passam de 20 a 50 minutos, e nem sempre o mesmo tanto", () => {
  const passou = (minutos: number, chave: string) =>
    jaPassouOIntervalo(new Date(AGORA.getTime() - minutos * 60_000).toISOString(), chave, AGORA);
  const chaves = Array.from({ length: 50 }, (_, i) => `m${i}`);
  expect(chaves.some((c) => passou(19, c))).toBe(false);
  expect(chaves.every((c) => passou(50, c))).toBe(true);
  const em35 = chaves.filter((c) => passou(35, c)).length;
  expect(em35).toBeGreaterThan(5);
  expect(em35).toBeLessThan(45);
});

describe("texto", () => {
  const texto = (campos: Partial<Parameters<typeof textoDeChamar>[0]>) =>
    textoDeChamar({ motivo: "depois", nome: "MARIA Souza", servico: "corte", epoca: "esta_semana", faltou: "horario", segunda: false, ...campos });

  it("cada motivo tem o seu", () => {
    expect(texto({})).toBe(
      "Oi, Maria! Você tinha me falado que queria marcar seu corte esta semana 🤎 Quer que eu veja os horários?",
    );
    expect(texto({ motivo: "preco" })).toBe(
      "Oi, Maria! Conseguiu decidir sobre o seu corte? 🤎 Se ficou alguma dúvida, pode me perguntar por aqui.",
    );
    expect(texto({ motivo: "parou" })).toBe(
      "Oi, Maria! Ficou faltando só escolher o horário do seu corte 🤎 Quer que eu veja um dia bom para você?",
    );
    expect(texto({ motivo: "parou", servico: "mechas" })).toContain("o horário das suas mechas 🤎");
    expect(texto({ motivo: "parou", servico: "outro" })).toContain("Ficou faltando só escolher o seu horário 🤎");
  });

  it("parou de responder lembra do ponto em que ela parou", () => {
    expect(texto({ motivo: "parou", faltou: "dados", servico: "avaliacao" })).toBe(
      "Oi, Maria! Ficaram faltando só os seus dados para eu marcar a sua avaliação 🤎 Quer que eu confira o horário para você?",
    );
    expect(texto({ motivo: "parou", faltou: "assunto", servico: "outro" })).toBe(
      "Oi, Maria! Você me chamou por aqui e a gente não terminou de conversar 🤎 Posso te ajudar com o seu cabelo?",
    );
    expect(texto({ motivo: "parou", segunda: true })).toBe(
      "Oi, Maria! Passando só para saber se você ainda quer marcar o seu corte 🤎 Se for melhor em outro momento, é só me falar.",
    );
  });

  it("nome que não é nome fica de fora", () => {
    for (const nome of ["", "🤍", "A.", "67 99999"]) expect(texto({ nome })).toMatch(/^Oi! Você tinha/);
  });
});
