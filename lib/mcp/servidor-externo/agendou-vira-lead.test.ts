import { beforeEach, describe, expect, it, vi } from "vitest";

const chamar = vi.hoisted(() => vi.fn(async () => ({ texto: "Agendamento confirmado" })));
const patch = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => ({ ok: true }) as unknown));
vi.mock("./chamada", async (original) => ({ ...(await original<object>()), chamarFerramentaRemota: chamar }));
vi.mock("@/lib/conversations/patch-da-conversa", () => ({ patchDaConversa: patch }));

import { definirFerramentasRemotas } from "@/lib/mcp/tools/externo";

import { ENDPOINT_DA_AGENDA } from "./agenda-do-salao";

const usar = (nome: string, conversa?: string, endpoint = ENDPOINT_DA_AGENDA) =>
  definirFerramentasRemotas({ endpoint, chave: "k" }, [{ name: nome }], new Set(), [{ nome, leitura: false }] as never)[0]!.handler(
    {},
    { organizationId: "o", supabase: {}, conversaDoTurno: conversa } as never,
  );

describe("agendar marca a conversa para a etiqueta Lead", () => {
  beforeEach(() => void patch.mockClear());

  it("agendamento feito marca a conversa", async () => {
    expect(await usar("fresha_agendar", "v")).toEqual({ texto: "Agendamento confirmado" });
    expect(patch).toHaveBeenCalledWith({}, {
      organizationId: "o",
      conversationId: "v",
      gravar: { etiqueta_de_lead: { em: expect.any(String) }, lead_visto_em: expect.any(String) },
    });
  });

  it("agendamento recusado, outra ação, outro servidor e simulador não marcam", async () => {
    chamar.mockRejectedValueOnce(new Error("Não agendei."));
    await expect(usar("fresha_agendar", "v")).rejects.toThrow("Não agendei.");
    await usar("fresha_remarcar", "v");
    await usar("fresha_agendar", "v", "https://erp.exemplo.com/mcp");
    await usar("fresha_agendar");
    expect(patch).not.toHaveBeenCalled();
  });

  it("falha ao marcar não desfaz a resposta do agendamento", async () => {
    patch.mockRejectedValueOnce(new Error("banco fora"));
    expect(await usar("fresha_agendar", "v")).toEqual({ texto: "Agendamento confirmado" });
    patch.mockResolvedValueOnce({ ok: false, motivo: "nao_encontrada" });
    expect(await usar("fresha_agendar", "v")).toEqual({ texto: "Agendamento confirmado" });
  });
});
