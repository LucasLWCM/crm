import { describe, expect, it } from "vitest";

import { rodarEtiquetaDeLead, type ConversaAgendada, type PortasDoLead } from "./etiqueta-de-lead";

const AGORA = new Date("2026-12-26T14:00:00Z");
const ha = (horas: number) => new Date(AGORA.getTime() - horas * 3_600_000).toISOString();

function mundo(conversas: ConversaAgendada[], opcoes: { etiquetas?: { id: string; nome: string }[]; naoPega?: boolean; fora?: string } = {}) {
  const noChat: Record<string, string[]> = { "1@lid": ["10", "77"], "2@lid": [] };
  const chamadas: string[] = [];
  const portas: PortasDoLead = {
    agora: () => AGORA,
    agendadas: async () => conversas,
    etiquetas: async () => {
      chamadas.push("etiquetas");
      return opcoes.etiquetas ?? [{ id: "18", nome: "Lead" }, { id: "77", nome: "Atendente" }];
    },
    doChat: async (chat) => {
      if (chat === opcoes.fora) throw new Error("fora do ar");
      return noChat[chat]!;
    },
    gravarNoChat: async (chat, ids) => {
      chamadas.push(`gravar ${chat}`);
      if (!opcoes.naoPega) noChat[chat] = ids;
    },
    concluir: async (c) => void chamadas.push(`concluir ${c.id}`),
    aoFalhar: () => undefined,
  };
  return { noChat, chamadas, rodar: () => rodarEtiquetaDeLead(portas) };
}
const c = (id: string, chatId: string | null = `${id}@lid`, em = ha(0)): ConversaAgendada => ({ id, chatId, em });

describe("etiqueta de lead", () => {
  it("sem agendamento novo, não consulta o WhatsApp", async () => {
    const m = mundo([]);
    expect(await m.rodar()).toEqual({ leads: 0, falhas: 0 });
    expect(m.chamadas).toEqual([]);
  });

  it("quem agendou ganha a etiqueta, sem perder as que já tinha", async () => {
    const m = mundo([c("1")]);
    // O WhatsApp leva alguns segundos para devolver a etiqueta: quem confirma é a rodada seguinte.
    expect(await m.rodar()).toEqual({ leads: 0, falhas: 0 });
    expect(m.noChat["1@lid"]).toEqual(["10", "77", "18"]);
    expect(m.chamadas).not.toContain("concluir 1");
    expect(await m.rodar()).toEqual({ leads: 1, falhas: 0 });
    expect(m.chamadas).toContain("concluir 1");
  });

  it("o nome pode estar em maiúsculas ou com espaço", async () => {
    const m = mundo([c("1")], { etiquetas: [{ id: "8", nome: " LEAD " }] });
    await m.rodar();
    expect(m.noChat["1@lid"]).toContain("8");
  });

  it("quem já tem a etiqueta não é gravada de novo", async () => {
    const m = mundo([c("1")]);
    m.noChat["1@lid"] = ["18"];
    expect(await m.rodar()).toEqual({ leads: 1, falhas: 0 });
    expect(m.chamadas).toEqual(["etiquetas", "concluir 1"]);
  });

  it("se o WhatsApp não guardou, tenta de novo na próxima rodada", async () => {
    const m = mundo([c("1")], { naoPega: true });
    await m.rodar();
    expect(await m.rodar()).toEqual({ leads: 0, falhas: 0 });
    expect(m.chamadas.filter((x) => x === "gravar 1@lid")).toHaveLength(2);
    expect(m.chamadas).not.toContain("concluir 1");
  });

  it("o erro de uma conversa não segura as outras", async () => {
    const m = mundo([c("1"), c("2")], { fora: "1@lid" });
    expect(await m.rodar()).toEqual({ leads: 0, falhas: 1 });
    expect(m.noChat["2@lid"]).toEqual(["18"]);
  });

  it("sem a etiqueta no celular, ou sem endereço, espera", async () => {
    const semEtiqueta = mundo([c("1")], { etiquetas: [] });
    expect(await semEtiqueta.rodar()).toEqual({ leads: 0, falhas: 1 });
    const semEndereco = mundo([c("1", null)]);
    expect(await semEndereco.rodar()).toEqual({ leads: 0, falhas: 0 });
    expect(semEndereco.chamadas).toEqual([]);
  });

  it("depois de um dia sem conseguir, desiste", async () => {
    const m = mundo([c("1", null, ha(25)), c("2", "2@lid", ha(25))]);
    expect(await m.rodar()).toEqual({ leads: 0, falhas: 0 });
    expect(m.chamadas).toEqual(["concluir 1", "concluir 2"]);
  });
});
