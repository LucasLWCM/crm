import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";

import { PainelDoSalao } from "./PainelDoSalao";

vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));

const agenda = (faltas: number) => ({
  agendamentos: 100, atendimentos: 80, faltas: 5, valor_centavos: 2400000, ticket_medio_centavos: 30000, taxa_de_faltas: faltas,
});
const ultimoPedido = () => new URL(vi.mocked(apiClient.get).mock.calls.at(-1)![0], "http://x").searchParams;

beforeEach(() => {
  vi.mocked(apiClient.get).mockReset().mockResolvedValue({
    data: {
      periodo: { de: "2026-12-01", ate: "2026-12-26" },
      comparado: { de: "2026-11-01", ate: "2026-11-26" },
      agenda: { atual: agenda(0.1), anterior: agenda(0.05) },
      whatsapp: {
        atual: { chamaram: 20, respondidas: 20, agendaram: 10, compareceram: 2, espera_mediana_s: 40, desde: "2026-12-23" },
        anterior: null,
      },
      recuperadas: { chamadas: 9, agendaram: 4, valor_centavos: 120000, por_motivo: { depois: 1, parou: 3, preco: 0 } },
    },
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PainelDoSalao hoje="2026-12-26" />
    </QueryClientProvider>,
  );
});

it("abre no mês corrente contra os mesmos dias do mês anterior", async () => {
  await screen.findByText("Funil do WhatsApp");
  expect(Object.fromEntries(ultimoPedido())).toEqual({ de: "2026-12-01", ate: "2026-12-26", comparar: "mes_anterior" });
});

it("falta que sobe é piora, e contato sem histórico não ganha comparação inventada", async () => {
  await screen.findByText("Funil do WhatsApp");
  expect(screen.getByText(/piorou/)).toBeTruthy();
  expect(screen.queryByText(/melhorou/)).toBeNull();
  expect(screen.getAllByText("sem período anterior")).toHaveLength(3);
});

it("trocar período e comparação pede os novos números", async () => {
  await screen.findByText("Funil do WhatsApp");
  fireEvent.change(screen.getByLabelText("Período"), { target: { value: "mes_passado" } });
  fireEvent.change(screen.getByLabelText("Comparar com"), { target: { value: "ano_anterior" } });
  await waitFor(() =>
    expect(Object.fromEntries(ultimoPedido())).toEqual({ de: "2026-11-01", ate: "2026-11-30", comparar: "ano_anterior" }),
  );
});

it("datas invertidas avisam e não consultam", async () => {
  await screen.findByText("Funil do WhatsApp");
  fireEvent.change(screen.getByLabelText("Período"), { target: { value: "datas" } });
  const antes = vi.mocked(apiClient.get).mock.calls.length;
  fireEvent.change(screen.getByLabelText("De"), { target: { value: "2026-12-30" } });
  expect(screen.getByRole("alert").textContent).toContain("92 dias");
  expect(vi.mocked(apiClient.get).mock.calls.length).toBe(antes);
});

it("mostra quantas voltaram pelo follow-up, por motivo", async () => {
  await screen.findByText("Recuperadas pelo follow-up");
  expect(screen.getByText("Receberam mensagem").nextSibling?.textContent).toBe("9");
  expect(screen.getByText("Agendaram depois").nextSibling?.textContent).toBe("4");
  expect(screen.getByText("Parou de responder: 3")).toBeTruthy();
});
