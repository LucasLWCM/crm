import { beforeEach, describe, expect, it, vi } from "vitest";

const listar = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => [{ name: "fresha_agendar" }]));
vi.mock("./chamada", async (original) => ({ ...(await original<object>()), listarFerramentasDoServidor: listar }));
vi.mock("./segredo", () => ({ abrirChaveMcpExterno: () => "chave" }));
vi.mock("@/lib/fresha/horas-da-equipe", () => ({ horasDaEquipe: vi.fn(async () => ["14:30", "16:00"]) }));

import { ENDPOINT_DA_AGENDA } from "./agenda-do-salao";
import { carregarServidorMcpExterno } from "./carregar";

function banco(endpoint: string) {
  return {
    from: (tabela: string) => {
      const q: Record<string, unknown> = {
        maybeSingle: async () => ({
          data: { organizations: { settings: { mcp_externo: { endpoint } } }, contacts: { id: "c", phone_number: "+5567900000000" } }[tabela] ?? null,
          error: null,
        }),
      };
      q.select = q.eq = () => q;
      return q;
    },
  } as never;
}

describe("horas da equipe no cabeçalho", () => {
  beforeEach(() => listar.mockClear());
  const carregar = (endpoint: string) => carregarServidorMcpExterno(banco(endpoint), "o", { contatoDoTurno: "c", noAtendimento: true, conversaDoTurno: "v" });

  it("chegam à agenda do salão", async () => {
    expect((await carregar(ENDPOINT_DA_AGENDA))?.cabecalhos).toMatchObject({ "X-Deskcomm-Horas-Da-Equipe": "14:30,16:00" });
  });

  it("não vão para outro servidor", async () => {
    expect((await carregar("https://erp.exemplo.com/mcp"))?.cabecalhos).not.toHaveProperty("X-Deskcomm-Horas-Da-Equipe");
  });
});
