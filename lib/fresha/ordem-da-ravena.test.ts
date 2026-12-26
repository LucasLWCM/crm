import { describe, expect, it } from "vitest";

import { lerOrdemDaRavena } from "./ordem-da-ravena";

const off = { ligar: false, numero: null };
const on = { ligar: true, numero: null };

describe("ligar e desligar a Ravena pelo WhatsApp", () => {
  it.each([
    ["Desativa a Ravena", off],
    ["Oi, bom dia! Pode desligar a Ravena por favor?", off],
    ["desative", off],
    ["quero que você desative a venda", off], // transcrição do áudio
    ["Ravena, para de atender por enquanto", off],
    ["Deixa só a recepcionista atendendo", off],
    ["desliga a ravena, só a equipe vai responder hoje", off],
    ["pausa a IA", off],
    ["desliga a ravena do whatsapp da shirley", { ligar: false, numero: "shirley" }],
    ["desliga a Ravena no salão", { ligar: false, numero: "salao" }],
    ["desliga a Ravena da Shirley e do salão", off],
    ["Ativa a Ravena de novo", on],
    ["pode ligar a Ravena", on],
    ["reativar", on],
    ["Ravena, volta a atender normal", on],
    ["religa a ravena no Atemporal", { ligar: true, numero: "salao" }],
  ])("%s", (t, r) => expect(lerOrdemDaRavena(t)).toEqual(r));

  it.each([
    "não desliga a Ravena", "desliga a Ravena amanhã", "desliga a ravena às 18h", "a Ravena está ligada?", "a Ravena está atendendo?",
    "desliga a Ravena e depois ativa", "por que a Ravena está desligada?", "deixa só a equipe atendendo e liga a Ravena",
  ])("na dúvida pergunta: %s", (t) => expect(lerOrdemDaRavena(t)).toBe("duvida"));

  it.each([
    "", "sim", "não", "para", "cancela", "bom dia", "liga para a Maria", "pode ligar", "volta", "pode voltar", "manda para a Ravena", "Mechas 1580",
    "desmarque as clientes de hoje à tarde", "reabra a agenda de hoje", "quem eu atendo amanhã?", "Ravena, remarque a Maria, ela disse que vai ligar",
    "quais são os agendamentos de hoje?", "obrigada Ravena", "fechei a venda", "a Lia está atendendo?",
  ])("não é com ela: %s", (t) => expect(lerOrdemDaRavena(t)).toBeNull());
});
