import { describe, expect, it } from "vitest";

import { clienteSoEncerrou, decidirRetomadaDaPausa, idDaPausa, type FalaDaConversa } from "./retomada-da-pausa";

const PAUSA_ATE = new Date("2026-12-25T17:34:00Z"); // 13h34 em Campo Grande
const DEPOIS = new Date("2026-12-25T17:36:00Z");
const FUSO = "America/Campo_Grande";

const equipe = (hora: string, body: string): FalaDaConversa => ({ direction: "outbound", sent_via: "external_device", body, em: new Date(hora) });
const cliente = (hora: string, body: string): FalaDaConversa => ({ direction: "inbound", sent_via: null, body, em: new Date(hora) });
const decidir = (falas: FalaDaConversa[], agora = DEPOIS, silenciadaAte = PAUSA_ATE) =>
  decidirRetomadaDaPausa({ falas, agora, silenciadaAte, fuso: FUSO });

describe("retomada quando a pausa de 1 hora vence", () => {
  it("a cliente mandou os dados e ficou sem resposta: retoma", () => {
    expect(decidir([cliente("2026-12-25T16:35:00Z", "Fátima Teste"), equipe("2026-12-25T16:34:00Z", "Vou precisar do nome dela.")])).toBe("retomar");
  });

  it("a equipe disse que ia marcar e parou: retoma, para a assistente conferir", () => {
    expect(decidir([equipe("2026-12-25T16:34:00Z", "Vou agendar aqui"), cliente("2026-12-25T16:33:00Z", "Maria, quinta às 14h")])).toBe("retomar");
  });

  it("pausa ainda valendo: espera", () => {
    expect(decidir([cliente("2026-12-25T16:35:00Z", "oi"), equipe("2026-12-25T16:34:00Z", "oi")], new Date("2026-12-25T17:33:00Z"))).toBe("esperar");
  });

  it("resposta pelo CRM cala só 5 minutos, mas a retomada espera a mesma 1 hora", () => {
    const falas: FalaDaConversa[] = [cliente("2026-12-25T16:36:00Z", "pode ser"), { ...equipe("2026-12-25T16:34:00Z", "Quinta às 14h?"), sent_via: "user" }];
    const silencioCurto = new Date("2026-12-25T16:39:00Z");
    expect(decidir(falas, new Date("2026-12-25T17:00:00Z"), silencioCurto)).toBe("esperar");
    expect(decidir(falas, DEPOIS, silencioCurto)).toBe("retomar");
  });

  it("a equipe perguntou e a cliente não respondeu: a vez é dela", () => {
    expect(decidir([equipe("2026-12-25T16:34:00Z", "Qual dia fica melhor para você? 🤎"), cliente("2026-12-25T16:30:00Z", "quero cortar")])).toBe("nada");
  });

  it("a mensagem automática do WhatsApp não conta como pergunta da equipe", () => {
    expect(decidir([equipe("2026-12-25T16:34:00Z", "*Mensagem automática* Como podemos ajudar?"), cliente("2026-12-25T16:33:00Z", "quero cortar")])).toBe("retomar");
  });

  it("a equipe puxou conversa e a cliente não escreveu nas últimas 24 horas: nada", () => {
    expect(decidir([equipe("2026-12-25T16:34:00Z", "Feliz Natal!"), cliente("2026-12-23T16:30:00Z", "obrigada")])).toBe("nada");
    expect(decidir([equipe("2026-12-25T16:34:00Z", "Feliz Natal!")])).toBe("nada");
  });

  it("a assistente ou um aviso já falou por último: nada", () => {
    expect(decidir([{ ...equipe("2026-12-25T16:40:00Z", "Agendado"), sent_via: "ai" }, equipe("2026-12-25T16:34:00Z", "ok")])).toBe("nada");
  });

  it("silêncio que não veio de uma pessoa: nada", () => {
    expect(decidir([cliente("2026-12-25T16:35:00Z", "oi")])).toBe("nada");
  });

  describe("a assistente foi religada no botão", () => {
    const LIGOU = new Date("2026-12-25T17:35:00Z");
    const religar = (falas: FalaDaConversa[], silenciadaAte = LIGOU) =>
      decidirRetomadaDaPausa({ falas, agora: DEPOIS, silenciadaAte, fuso: FUSO, religadaEm: LIGOU });

    it("a cliente escreveu e ninguém respondeu: retoma", () => {
      expect(religar([cliente("2026-12-25T17:20:00Z", "Tem horário amanhã?")])).toBe("retomar");
    });

    it("a recepcionista falou há poucos minutos: retoma já, sem esperar a 1 hora", () => {
      expect(religar([cliente("2026-12-25T17:33:00Z", "pode ser"), equipe("2026-12-25T17:30:00Z", "Quinta às 14h?")])).toBe("retomar");
      expect(religar([equipe("2026-12-25T17:30:00Z", "Vou agendar"), cliente("2026-12-25T17:29:00Z", "quinta 14h")])).toBe("retomar");
    });

    it("a recepcionista perguntou e a cliente não respondeu: a vez é dela", () => {
      expect(religar([equipe("2026-12-25T17:30:00Z", "Qual dia?"), cliente("2026-12-25T17:29:00Z", "quero cortar")])).toBe("nada");
    });

    it("a recepcionista respondeu depois de religar: vale a pausa de 1 hora", () => {
      expect(religar([equipe("2026-12-25T17:35:30Z", "Vou ver")], new Date("2026-12-25T18:35:30Z"))).toBe("esperar");
      expect(religar([equipe("2026-12-25T17:35:30Z", "Vou ver")])).toBe("esperar");
    });
  });

  it("à noite não puxa conversa; responde quem está esperando", () => {
    const noite = new Date("2026-12-26T01:40:00Z"); // 21h40
    const ate = new Date("2026-12-26T01:34:00Z");
    expect(decidir([equipe("2026-12-26T00:34:00Z", "Vou agendar"), cliente("2026-12-26T00:33:00Z", "quinta 14h")], noite, ate)).toBe("esperar");
    expect(decidir([cliente("2026-12-26T00:35:00Z", "quinta 14h"), equipe("2026-12-26T00:34:00Z", "Qual dia?")], noite, ate)).toBe("retomar");
    const manha = new Date("2026-12-26T12:01:00Z"); // 8h01
    expect(decidir([equipe("2026-12-26T00:34:00Z", "Vou agendar"), cliente("2026-12-26T00:33:00Z", "quinta 14h")], manha, ate)).toBe("retomar");
  });

  it.each([
    [["Feliz Natal! 💐✨"], true],
    [["Combinado", "Ok obrigada"], true],
    [["🤎"], true],
    [["Combinado", "Fátima Teste 05/03/1990"], false],
    [["pode ser sim"], false],
    [["quanto custa?"], false],
    [[null], false],
  ])("a cliente só encerrou? %j → %s", (textos, esperado) => {
    const falas = [...textos.map((t) => cliente("2026-12-25T16:35:00Z", t as string)), equipe("2026-12-25T16:34:00Z", "te espero"), cliente("2026-12-25T16:30:00Z", "quero cortar")];
    expect(clienteSoEncerrou(falas)).toBe(esperado);
  });

  it("a mesma pausa gera sempre o mesmo id: nunca dois turnos", () => {
    const a = idDaPausa("c1", "2026-12-25T17:34:00+00:00");
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(idDaPausa("c1", "2026-12-25T17:34:00+00:00")).toBe(a);
    expect(idDaPausa("c1", "2026-12-25T18:34:00+00:00")).not.toBe(a);
  });
});
