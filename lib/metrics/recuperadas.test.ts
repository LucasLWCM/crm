import { expect, it } from "vitest";

import { recuperacao, resumoDasRecuperadas, type CartaoChamado } from "./recuperadas";

const chamada = (em: string, enviada = true) => ({ motivo: "parou" as const, leitura: "m", em, enviada });
const agora = new Date("2027-01-20T15:00:00Z");

it("agendar até 15 dias depois da mensagem é recuperada, com o motivo e o valor", () => {
  const dados = { chamadas: [chamada("2027-01-10T15:00:00Z")] };
  expect(recuperacao(dados, 25000, agora)).toEqual({ em: agora.toISOString(), motivo: "parou", valor_centavos: 25000 });
  expect(recuperacao({ chamadas: [chamada("2027-01-04T15:00:00Z")] }, 1, agora)).toBeNull();
});

it("sem mensagem enviada ninguém foi recuperada, e a mesma mensagem recupera uma vez só", () => {
  expect(recuperacao({}, 1, agora)).toBeNull();
  expect(recuperacao({ chamadas: [chamada("2027-01-19T15:00:00Z", false)] }, 1, agora)).toBeNull();
  const recuperada = { em: "2027-01-12T15:00:00Z", motivo: "parou" as const, valor_centavos: 1 };
  expect(recuperacao({ chamadas: [chamada("2027-01-10T15:00:00Z")], recuperada }, 1, agora)).toBeNull();
});

it("soma por período, no dia do salão, e só dá valor a quem está marcada ou já veio", () => {
  const cartao = (c: Partial<CartaoChamado>): CartaoChamado => ({
    contato: "a", chamadas: [chamada("2027-01-10T15:00:00Z")], recuperada: null, valorCentavos: null, situacao: "outra", ...c,
  });
  const em = "2027-01-12T15:00:00Z";
  const r = (motivo: "parou" | "preco" | "depois", quando = em) => ({ em: quando, motivo, valor_centavos: 20000 });
  expect(
    resumoDasRecuperadas(
      [
        cartao({ contato: "a", recuperada: r("parou"), situacao: "marcada" }),
        cartao({ contato: "b", recuperada: r("preco"), situacao: "veio", valorCentavos: 30000 }),
        cartao({ contato: "c", recuperada: r("depois"), situacao: "outra" }), // cancelou depois
        cartao({ contato: "d", chamadas: [chamada("2027-01-10T15:00:00Z"), chamada("2027-01-14T15:00:00Z")] }),
        cartao({ contato: "e", chamadas: [chamada("2027-01-10T15:00:00Z", false)] }),
        cartao({ contato: "f", chamadas: [chamada("2027-02-01T02:00:00Z")] }), // 31/01, 22h no salão
        cartao({ contato: "g", chamadas: [chamada("2026-12-31T15:00:00Z")], recuperada: r("parou", "2027-02-02T15:00:00Z") }),
      ],
      { de: "2027-01-01", ate: "2027-01-31" },
      "America/Campo_Grande",
    ),
  ).toEqual({ chamadas: 5, agendaram: 3, valor_centavos: 50000, por_motivo: { parou: 1, preco: 1, depois: 1 } });
});
