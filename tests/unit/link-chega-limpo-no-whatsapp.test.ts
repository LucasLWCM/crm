/** Medido em 24/12/2026: a cliente recebeu "[localização](https://…)" e uma prévia quebrada. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { formatarParaWhatsApp } from "@/lib/agent-engine/agent/formato-whatsapp";
import { WahaClient } from "@/lib/waha/client";

const MAPA = "https://maps.app.goo.gl/VwoWeHhzUe6HQ2Hn6";

describe("link em Markdown vira link comum", () => {
  it.each([
    [`Estamos na [localização](${MAPA}). A entrada é pelas escadas.`, `Estamos na localização:\n${MAPA}\nA entrada é pelas escadas.`],
    [`[Endereço](${MAPA})`, `Endereço:\n${MAPA}`],
    [`[Endereço:](${MAPA})`, `Endereço:\n${MAPA}`],
    [`Olha: [${MAPA}](${MAPA})`, `Olha: ${MAPA}`],
    [`Endereço: ${MAPA}`, `Endereço: ${MAPA}`],
    ["Tenho [dois] horários (manhã e tarde)", "Tenho [dois] horários (manhã e tarde)"],
  ])("%s", (entrada, saida) => expect(formatarParaWhatsApp(entrada)).toBe(saida));
});

describe("envio sem prévia", () => {
  afterEach(() => vi.unstubAllGlobals());

  async function corpo(texto: string) {
    const rede = vi.fn<typeof fetch>(async () => new Response("{}"));
    vi.stubGlobal("fetch", rede);
    await new WahaClient("http://waha", "chave").sendMessage("s", "55@c.us", texto);
    return JSON.parse(String(rede.mock.calls[0]![1]!.body)) as Record<string, unknown>;
  }

  it("com link, pede ao WAHA para não gerar prévia", async () => {
    expect((await corpo(`Endereço: ${MAPA}`)).linkPreview).toBe(false);
  });

  it("sem link, o corpo continua o mesmo", async () => {
    expect(await corpo("oi")).toEqual({ session: "s", chatId: "55@c.us", text: "oi" });
  });
});
