/**
 * Texto cortado por tamanho pode partir um emoji ao meio, e a OpenAI recusa o pedido INTEIRO
 * ("Invalid body: failed to parse JSON value"). Medido em 23/12/2026 no fechamento do turno.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchDoProvedor } from "@/lib/agent-engine/edge/llm/providers";

const URL_DA_API = "https://api.openai.com/v1/responses";

async function corpoEnviado(corpo: string): Promise<string> {
  const rede = vi.fn<typeof fetch>(async () => new Response("{}"));
  vi.stubGlobal("fetch", rede);
  await fetchDoProvedor(URL_DA_API)(URL_DA_API, { method: "POST", body: corpo });
  return String(rede.mock.calls[0]![1]!.body);
}

afterEach(() => vi.unstubAllGlobals());

describe("emoji cortado no corpo da chamada", () => {
  it("troca a metade solta e preserva o resto, inclusive emoji inteiro", async () => {
    const corpo = await corpoEnviado(JSON.stringify({ input: [{ content: "oi 🤎 tchau " + "🤎".slice(0, 1) + "…" }], n: 1 }));
    expect(JSON.parse(corpo)).toEqual({ input: [{ content: "oi 🤎 tchau \uFFFD…" }], n: 1 });
  });

  it("corpo sem metade solta sai idêntico", async () => {
    const original = JSON.stringify({ a: "🤎", b: "texto com \\ud83e escrito" });
    expect(await corpoEnviado(original)).toBe(original);
  });

  it("corpo que não é JSON sai idêntico", async () => {
    expect(await corpoEnviado("a \\ud83e b")).toBe("a \\ud83e b");
  });
});
