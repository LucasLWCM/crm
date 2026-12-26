import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";

import { BotaoDaAssistente } from "./BotaoDaAssistente";

vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), patch: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => ({ activeOrg: { role: "manager" } }) }));

const OFF = "2026-12-26T12:00:00.000Z";
const numeros = (shirley: string | null, salao: string | null) => [
  { id: "s", nome: "Shirley", desligada_em: shirley },
  { id: "a", nome: "Atemporal", desligada_em: salao },
];
const abrir = async (ns: ReturnType<typeof numeros>, pode_mudar = true) => {
  vi.mocked(apiClient.get).mockResolvedValue({ data: { numeros: ns, pode_mudar } });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <BotaoDaAssistente />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByTestId("botao-da-assistente"));
};
beforeEach(() => void vi.mocked(apiClient.patch).mockReset());

it("um clique desliga em todos os números, e o botão passa a dizer que está desligada", async () => {
  vi.mocked(apiClient.patch).mockResolvedValue({ data: { numeros: numeros(OFF, OFF), conversas: 0 } });
  await abrir(numeros(null, null));
  fireEvent.click(await screen.findByRole("switch", { name: "Ravena atendendo" }));
  await waitFor(() => expect(apiClient.patch).toHaveBeenCalledWith("/api/v1/assistente", { ligada: false }));
  await waitFor(() => expect(screen.getByTestId("botao-da-assistente").dataset.estado).toBe("desligada"));
});

it("desliga em um número só", async () => {
  vi.mocked(apiClient.patch).mockResolvedValue({ data: { numeros: numeros(null, OFF), conversas: 0 } });
  await abrir(numeros(null, null));
  fireEvent.click(await screen.findByRole("switch", { name: "WhatsApp Atemporal" }));
  await waitFor(() => expect(apiClient.patch).toHaveBeenCalledWith("/api/v1/assistente", { ligada: false, ids: ["a"] }));
  await waitFor(() => expect(screen.getByTestId("botao-da-assistente").dataset.estado).toBe("em parte"));
});

it("quem só atende vê o estado e não muda", async () => {
  await abrir(numeros(OFF, OFF), false);
  for (const s of await screen.findAllByRole("switch")) expect((s as HTMLButtonElement).disabled).toBe(true);
});
