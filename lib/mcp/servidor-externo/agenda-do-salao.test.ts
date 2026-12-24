import { afterEach, describe, expect, it, vi } from "vitest";

import { ENDPOINT_DA_AGENDA, ehAgendaDoSalao, fetchDaAgenda } from "./agenda-do-salao";
import { conferirEndpointSeguro } from "./registro";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("agenda do salão na rede interna", () => {
  it("em produção o cadastro aceita só o endereço exato da agenda", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => conferirEndpointSeguro(ENDPOINT_DA_AGENDA)).not.toThrow();
    for (const outro of [
      "http://fresha-api:8000/outra",
      "http://fresha-api:9000/mcp",
      "http://redis:6379/mcp",
      "http://127.0.0.1:8000/mcp",
    ]) {
      expect(ehAgendaDoSalao(outro)).toBe(false);
      expect(() => conferirEndpointSeguro(outro)).toThrow(/unsafe_url/);
    }
  });

  it("troca o endereço pelo que o ambiente declara e não segue redirect", async () => {
    vi.stubEnv("FRESHA_API_BASE_URL", "http://127.0.0.1:8000/");
    const rede = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", rede);
    await fetchDaAgenda(new URL(ENDPOINT_DA_AGENDA), { method: "POST" });
    expect(rede).toHaveBeenCalledWith("http://127.0.0.1:8000/mcp", { method: "POST", redirect: "manual" });
  });

  it("recusa qualquer outro endereço e ambiente sem a agenda", async () => {
    vi.stubEnv("FRESHA_API_BASE_URL", "http://127.0.0.1:8000");
    await expect(fetchDaAgenda("http://redis:6379/mcp")).rejects.toThrow(/fora da agenda/);
    vi.stubEnv("FRESHA_API_BASE_URL", "");
    await expect(fetchDaAgenda(ENDPOINT_DA_AGENDA)).rejects.toThrow(/FRESHA_API_BASE_URL/);
  });
});
