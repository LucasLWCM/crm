// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INTERVALO_VISIVEL_MS, assinarPorConsulta, casaComFiltro, modoConsulta } from "./consulta-de-mudancas";

const ORG = "organization_id=eq.o1";
let respostas: { mudancas?: unknown[]; excedeu?: boolean; status?: number }[] = [];
let urls: URL[] = [];
let cancelar: (() => void)[] = [];
const eventos: { eventType?: string; tipo?: string; new?: { id: string } }[] = [];

function msg(id: string, segundosAtras: number, criadaHa = segundosAtras) {
  const t = (s: number) => new Date(Date.now() - s * 1000).toISOString();
  return { tabela: "messages", linha: { id, organization_id: "o1", conversation_id: "c1", created_at: t(criadaHa), updated_at: t(segundosAtras) } };
}
function assinar(extra: Partial<Parameters<typeof assinarPorConsulta>[0]> = {}) {
  const c = assinarPorConsulta({ event: "*", table: "messages", filter: ORG, entregar: (p) => eventos.push(p as never), aoMudarEstado: () => {}, ...extra });
  cancelar.push(c);
  return c;
}
const passar = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-25T12:00:00Z") });
  respostas = []; urls = []; cancelar = []; eventos.length = 0;
  vi.stubGlobal("fetch", async (u: string) => {
    urls.push(new URL(u, "http://x"));
    const r = respostas.shift() ?? {};
    return Response.json({ data: { ate: new Date().toISOString(), mudancas: r.mudancas ?? [], excedeu: r.excedeu ?? false } }, { status: r.status ?? 200 });
  });
});
afterEach(() => { cancelar.forEach((c) => c()); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("tempo real por consulta", () => {
  it("vários canais dividem uma requisição só, e a primeira só acerta o relógio", async () => {
    assinar(); assinar({ table: "conversations" }); assinar({ filter: "conversation_id=eq.c1" });
    await passar(0);
    expect(urls).toHaveLength(1);
    expect(urls[0]!.searchParams.get("tabelas")).toBe("conversations,messages");
    expect(urls[0]!.searchParams.get("desde")).toBeNull();
  });

  it("linha nova vira INSERT, mudança vira UPDATE, repetida não sai de novo", async () => {
    assinar();
    await passar(0);
    await passar(INTERVALO_VISIVEL_MS - 1);
    const nova = msg("m1", 1);
    respostas = [{ mudancas: [nova, msg("m0", 1, 9999)] }, { mudancas: [nova] }];
    await passar(1);
    expect(eventos.map((e) => [e.eventType, e.new?.id])).toEqual([["INSERT", "m1"], ["UPDATE", "m0"]]);
    await passar(INTERVALO_VISIVEL_MS);
    expect(eventos).toHaveLength(2);
  });

  it("entrega só a quem pediu aquele evento e aquele filtro", async () => {
    assinar({ event: "INSERT" }); assinar({ filter: "conversation_id=eq.outra" });
    await passar(0);
    respostas = [{ mudancas: [msg("m0", 1, 9999), msg("m1", 1)] }];
    await passar(INTERVALO_VISIVEL_MS);
    expect(eventos.map((e) => e.new?.id)).toEqual(["m1"]);
  });

  it("falhou: espera mais, e a volta relê desde a última resposta boa", async () => {
    const estados: boolean[] = [];
    assinar({ aoMudarEstado: (s) => estados.push(s) });
    await passar(0);
    respostas = [{ status: 500 }, { mudancas: [msg("m1", 1)] }];
    await passar(INTERVALO_VISIVEL_MS);
    await passar(INTERVALO_VISIVEL_MS);
    expect(urls).toHaveLength(2);
    await passar(INTERVALO_VISIVEL_MS);
    expect(estados).toEqual([true, false, true]);
    expect(urls[2]!.searchParams.get("desde")).toBe(urls[1]!.searchParams.get("desde"));
    expect(eventos).toHaveLength(1);
  });

  it("mudança demais pede a recarga da tela; sem assinante o relógio para", async () => {
    const c = assinar();
    await passar(0);
    respostas = [{ excedeu: true, mudancas: [msg("m1", 1)] }];
    await passar(INTERVALO_VISIVEL_MS);
    expect(eventos).toEqual([{ tipo: "reassinado" }]);
    c();
    await passar(10 * INTERVALO_VISIVEL_MS);
    expect(urls).toHaveLength(2);
  });

  it("filtro e chave da instalação", () => {
    expect(casaComFiltro({ a: 1 }, "a=eq.1")).toBe(true);
    expect(casaComFiltro({ a: 1 }, "a=eq.2")).toBe(false);
    expect(modoConsulta()).toBe(false);
    window.__PUBLIC_ENV__ = { TEMPO_REAL_MODO: "consulta" } as never;
    expect(modoConsulta()).toBe(true);
    delete window.__PUBLIC_ENV__;
  });
});
