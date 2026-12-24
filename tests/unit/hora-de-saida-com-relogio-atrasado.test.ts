/**
 * O relógio do servidor pode estar atrasado em relação ao do canal, que carimba a mensagem
 * recebida. Com 82 s de atraso (medido em 23/12/2026), a resposta era gravada ANTES da pergunta:
 * a IA lia a conversa fora de ordem e achava que o cliente tinha recusado o horário recém-oferecido.
 */
import { describe, expect, it } from "vitest";

import { horaDeSaida } from "@/lib/messaging/hora-de-saida";

const AGORA = Date.parse("2026-12-24T01:26:56.406Z");

describe("horaDeSaida", () => {
  it("nunca grava a resposta antes da última mensagem da conversa", () => {
    expect(horaDeSaida("2026-12-24T01:27:18.000Z", AGORA)).toBe("2026-12-24T01:27:18.001Z");
  });

  it("mantém a ordem entre duas respostas seguidas", () => {
    const primeira = horaDeSaida("2026-12-24T01:27:18.000Z", AGORA);
    expect(horaDeSaida(primeira, AGORA + 5) > primeira).toBe(true);
  });

  it("com o relógio certo, vale o relógio", () => {
    expect(horaDeSaida("2026-12-24T01:20:00.000Z", AGORA)).toBe("2026-12-24T01:26:56.406Z");
    expect(horaDeSaida(null, AGORA)).toBe("2026-12-24T01:26:56.406Z");
  });

  it("não segue uma hora absurda no futuro nem ilegível", () => {
    expect(horaDeSaida("2027-06-01T00:00:00.000Z", AGORA)).toBe("2026-12-24T01:26:56.406Z");
    expect(horaDeSaida("ontem", AGORA)).toBe("2026-12-24T01:26:56.406Z");
  });
});
