/** Medido em 23/12/2026: "Vou repassar seu caso para a nossa equipe" saía sem a passagem, porque o objeto afasta o verbo do alvo. */
import { describe, expect, it } from "vitest";

import { detectHumanHandoffPromise } from "@/lib/agent-engine/guardrails/human-promise";

describe("promessa de passagem com o objeto no meio", () => {
  it.each([
    "Vou repassar seu caso para a nossa equipe avaliar e falar com você",
    "Vou repassar sua dúvida para a nossa equipe te responder, tá?",
    "Vou encaminhar o seu pedido de orçamento para a nossa equipe",
  ])("é promessa: %s", (frase) => expect(detectHumanHandoffPromise(frase)).toBe(true));

  it.each([
    "Vou passar o valor certinho para você. A equipe atende de terça a sábado.",
    "Vou repassar os valores para você e a equipe te espera no sábado",
    "Quando chegar, mostre a autorização do médico para a nossa equipe",
  ])("não é promessa: %s", (frase) => expect(detectHumanHandoffPromise(frase)).toBe(false));
});
