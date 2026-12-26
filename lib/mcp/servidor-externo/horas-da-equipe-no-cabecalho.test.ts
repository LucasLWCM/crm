import { beforeEach, describe, expect, it, vi } from "vitest";

const listar = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => [{ name: "fresha_agendar" }]));
vi.mock("./chamada", async (original) => ({ ...(await original<object>()), listarFerramentasDoServidor: listar }));
vi.mock("./segredo", () => ({ abrirChaveMcpExterno: () => "chave" }));
vi.mock("@/lib/fresha/horas-da-equipe", () => ({ horasDaEquipe: vi.fn(async () => ["14:30", "16:00"]) }));
vi.mock("@/lib/fresha/ordens-do-gerente-portas", () => ({ horasDaGerencia: vi.fn(async () => ["16:00", "17:10"]) }));

import { ENDPOINT_DA_AGENDA } from "./agenda-do-salao";
import { carregarServidorMcpExterno } from "./carregar";

function banco(endpoint: string, metadata: unknown = {}, falha = false) {
  return {
    from: (tabela: string) => {
      const q: Record<string, unknown> = {
        maybeSingle: async () => ({
          data: {
            conversations: { channel_session_id: "s" },
            channel_sessions: { metadata }, organizations: { settings: { mcp_externo: { endpoint } } }, contacts: { id: "c", phone_number: "+5567900000000" } }[tabela] ?? null,
          error: falha && tabela === "channel_sessions" ? { message: "fora do ar" } : null,
        }),
      };
      q.select = q.eq = q.gte = () => q;
      return q;
    },
  } as never;
}

describe("horas da equipe no cabeçalho", () => {
  beforeEach(() => listar.mockClear());
  const carregar = (endpoint: string) => carregarServidorMcpExterno(banco(endpoint), "o", { contatoDoTurno: "c", noAtendimento: true, conversaDoTurno: "v" });

  it("chegam à agenda do salão", async () => {
    expect((await carregar(ENDPOINT_DA_AGENDA))?.cabecalhos).toMatchObject({ "X-Deskcomm-Horas-Da-Equipe": "14:30,16:00,17:10" });
  });

  it("não vão para outro servidor", async () => {
    expect((await carregar("https://erp.exemplo.com/mcp"))?.cabecalhos).not.toHaveProperty("X-Deskcomm-Horas-Da-Equipe");
  });
});

describe("de quem é a agenda, pelo número da conversa", () => {
  const carregar = (...a: Parameters<typeof banco>) =>
    carregarServidorMcpExterno(banco(...a), "o", { contatoDoTurno: "c", noAtendimento: true, conversaDoTurno: "v" });

  it("o número da Shirley não manda nada: só a agenda dela", async () => {
    expect((await carregar(ENDPOINT_DA_AGENDA))?.cabecalhos).not.toHaveProperty("X-Deskcomm-Agenda");
  });
  it("o número do salão abre as três agendas", async () => {
    expect((await carregar(ENDPOINT_DA_AGENDA, { agenda: "salao" }))?.cabecalhos).toMatchObject({ "X-Deskcomm-Agenda": "salao" });
  });
  it("sem saber de que número é, a agenda fica fora do turno", async () => {
    expect(await carregar(ENDPOINT_DA_AGENDA, {}, true)).toBeNull();
  });
});
