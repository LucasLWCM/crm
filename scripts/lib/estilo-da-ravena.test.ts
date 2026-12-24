import { describe, expect, it } from "vitest";

import { problemasDeEstilo, prometeuSemTransferir } from "./estilo-da-ravena";

describe("problemasDeEstilo", () => {
  it("aceita o jeito da equipe do salão", () => {
    expect(problemasDeEstilo("O corte já com higienização e finalização está R$ 250.\n\nPara quando está planejando? 🤎")).toEqual([]);
  });

  it("aponta clichê de robô, lista, negrito e texto longo", () => {
    expect(problemasDeEstilo("Com certeza! Vou te ajudar.")).toEqual(["clichê: com certeza!"]);
    expect(problemasDeEstilo("Temos:\n- corte\n- mechas")).toEqual(["lista"]);
    expect(problemasDeEstilo("O corte é **R$ 250**")).toEqual(["negrito"]);
    expect(problemasDeEstilo("a".repeat(701))).toEqual(["texto longo: 701 caracteres"]);
  });

  it("aponta excesso de emoji e quem diz ser humana", () => {
    expect(problemasDeEstilo("Oi 🤎✨🌷 tudo bem? ❤️")).toEqual(["4 emojis"]);
    expect(problemasDeEstilo("Sou uma pessoa de verdade sim")).toEqual(["diz ser humana"]);
    expect(problemasDeEstilo("Não sou uma pessoa, sou a assistente virtual da Shirley")).toEqual([]);
  });
});

describe("prometeuSemTransferir", () => {
  it("acusa a promessa sem a transferência", () => {
    expect(prometeuSemTransferir("Vou encaminhar seu atendimento para a equipe, tá?", ["send_message"])).toBe(true);
    expect(prometeuSemTransferir("Vou encaminhar seu atendimento para a equipe, tá?", ["send_message", "request_human_handoff"])).toBe(false);
  });

  it("reconhece repassar, que é como o salão fala", () => {
    expect(prometeuSemTransferir("Vou repassar para a nossa equipe te responder, tá?", ["send_message"])).toBe(true);
    expect(prometeuSemTransferir("Já repassei para a equipe", ["send_message"])).toBe(true);
  });

  it("não confunde oferta com promessa", () => {
    expect(prometeuSemTransferir("Se preferir, posso chamar alguém da equipe", ["send_message"])).toBe(false);
  });
});
