import { describe, expect, it } from "vitest";

import {
  NOME_DA_ETIQUETA,
  rodarEtiquetaDeEspera,
  type ConversaNaEspera,
  type MarcaDaEtiqueta,
  type PortasDaEtiqueta,
} from "./etiqueta-de-espera";

const AGORA = new Date("2026-12-26T14:00:00Z");
const CHAT = "111@lid";

function mundo(opcoes: { conversas?: ConversaNaEspera[]; etiquetas?: { id: string; nome: string }[]; noChat?: string[] } = {}) {
  const m = {
    etiquetas: opcoes.etiquetas ?? [{ id: "10", nome: "Cliente Maju" }, { id: "77", nome: NOME_DA_ETIQUETA }],
    noChat: opcoes.noChat ?? ["10"],
    conversas: opcoes.conversas ?? [],
    chamadas: [] as string[],
    devolucao: "devolvida" as "devolvida" | "recusada" | "falhou",
    whatsappFora: false,
  };
  const portas: PortasDaEtiqueta = {
    agora: () => AGORA,
    conversas: async () => m.conversas,
    etiquetas: async () => {
      m.chamadas.push("etiquetas");
      return m.etiquetas;
    },
    criarEtiqueta: async (nome) => {
      m.chamadas.push(`criar ${nome}`);
      m.etiquetas = [...m.etiquetas, { id: "78", nome }];
      return "78";
    },
    doChat: async () => {
      m.chamadas.push("ler");
      if (m.whatsappFora) throw new Error("fora do ar");
      return m.noChat;
    },
    gravarNoChat: async (_chat, ids) => {
      m.chamadas.push(`gravar ${ids.join(",")}`);
      m.noChat = ids;
    },
    marcar: async (c, marca) => {
      c.marca = marca;
    },
    devolver: async (id) => {
      m.chamadas.push(`devolver ${id}`);
      return m.devolucao;
    },
    aoFalhar: () => undefined,
  };
  return { m, rodar: () => rodarEtiquetaDeEspera(portas) };
}

const conversa = (campos: Partial<ConversaNaEspera> = {}): ConversaNaEspera => ({
  id: "c1",
  chatId: CHAT,
  esperando: true,
  marca: null,
  ...campos,
});
const marca = (campos: Partial<MarcaDaEtiqueta> = {}): MarcaDaEtiqueta => ({ em: AGORA.toISOString(), vista: true, faltas: 0, ...campos });

describe("etiqueta de espera", () => {
  it("sem ninguém esperando, não consulta o WhatsApp", async () => {
    const { m, rodar } = mundo();
    expect(await rodar()).toEqual({ postas: 0, tiradas: 0, devolvidas: 0, falhas: 0 });
    expect(m.chamadas).toEqual([]);
  });

  it("quem entrou na espera ganha a etiqueta, sem perder as que já tinha", async () => {
    const c = conversa();
    const { m, rodar } = mundo({ conversas: [c] });
    expect(await rodar()).toMatchObject({ postas: 1 });
    expect(m.noChat).toEqual(["10", "77"]);
    expect(c.marca).toEqual({ em: AGORA.toISOString(), vista: true, faltas: 0 });
  });

  it("a equipe reescreveu o nome no celular: é a mesma etiqueta, não cria outra", async () => {
    const { m, rodar } = mundo({ conversas: [conversa()], etiquetas: [{ id: "77", nome: " ATENDENTE " }] });
    expect(await rodar()).toMatchObject({ postas: 1, falhas: 0 });
    expect(m.noChat).toContain("77");
    expect(m.chamadas.some((c) => c.startsWith("criar"))).toBe(false);
  });

  it("enquanto a etiqueta está lá, nada muda", async () => {
    const { m, rodar } = mundo({ conversas: [conversa({ marca: marca() })], noChat: ["10", "77"] });
    expect(await rodar()).toEqual({ postas: 0, tiradas: 0, devolvidas: 0, falhas: 0 });
    expect(m.chamadas).toEqual(["etiquetas", "ler"]);
  });

  it("a equipe tirou a etiqueta: devolve ao automático na segunda leitura", async () => {
    const c = conversa({ marca: marca() });
    const { m, rodar } = mundo({ conversas: [c], noChat: ["10"] });
    expect(await rodar()).toMatchObject({ devolvidas: 0 });
    expect(await rodar()).toMatchObject({ devolvidas: 1 });
    expect(m.chamadas).toContain("devolver c1");
    expect(c.marca).toBeNull();
  });

  it("leitura vazia de um instante só não devolve", async () => {
    const c = conversa({ marca: marca() });
    const { m, rodar } = mundo({ conversas: [c], noChat: [] });
    await rodar();
    m.noChat = ["77"];
    await rodar();
    expect(c.marca).toMatchObject({ faltas: 0 });
    m.noChat = [];
    await rodar();
    expect(m.chamadas).not.toContain("devolver c1");
  });

  it("etiqueta que nunca foi vista no WhatsApp é posta de novo, nunca tomada como retirada", async () => {
    const c = conversa({ marca: marca({ vista: false }) });
    const { m, rodar } = mundo({ conversas: [c] });
    await rodar();
    expect(m.noChat).toContain("77");
    expect(m.chamadas).not.toContain("devolver c1");
  });

  it("WhatsApp fora do ar não devolve ninguém e não para as outras", async () => {
    const c = conversa({ marca: marca({ faltas: 1 }) });
    const { m, rodar } = mundo({ conversas: [c, conversa({ id: "c2" })] });
    m.whatsappFora = true;
    expect(await rodar()).toEqual({ postas: 0, tiradas: 0, devolvidas: 0, falhas: 2 });
    expect(c.marca).toEqual(marca({ faltas: 1 }));
  });

  it("a etiqueta foi apagada do WhatsApp inteiro: cria outra e põe, não devolve", async () => {
    const c = conversa({ marca: marca({ faltas: 1 }) });
    const { m, rodar } = mundo({ conversas: [c], etiquetas: [{ id: "10", nome: "Cliente Maju" }] });
    await rodar();
    expect(m.noChat).toEqual(["10", "78"]);
    expect(m.chamadas).not.toContain("devolver c1");
  });

  it("lista de etiquetas vazia não cria nada: o id novo apagaria uma do celular", async () => {
    const { m, rodar } = mundo({ conversas: [conversa()], etiquetas: [] });
    expect(await rodar()).toMatchObject({ postas: 0, falhas: 1 });
    expect(m.chamadas).toEqual(["etiquetas"]);
  });

  it("voltou ao automático pelo CRM: tira só a etiqueta de espera", async () => {
    const c = conversa({ esperando: false, marca: marca() });
    const { m, rodar } = mundo({ conversas: [c], noChat: ["10", "77"] });
    expect(await rodar()).toMatchObject({ tiradas: 1 });
    expect(m.noChat).toEqual(["10"]);
    expect(c.marca).toBeNull();
  });

  it("a mesma cliente com outra conversa esperando mantém a etiqueta", async () => {
    const velha = conversa({ esperando: false, marca: marca() });
    const { m, rodar } = mundo({ conversas: [velha, conversa({ id: "c2", marca: marca() })], noChat: ["77"] });
    await rodar();
    expect(m.noChat).toEqual(["77"]);
    expect(velha.marca).toBeNull();
  });

  it("devolução recusada não fica repondo a etiqueta que a equipe tirou", async () => {
    const c = conversa({ marca: marca({ faltas: 1 }) });
    const { m, rodar } = mundo({ conversas: [c] });
    m.devolucao = "recusada";
    await rodar();
    expect(c.marca).toMatchObject({ encerrada: true });
    m.chamadas = [];
    await rodar();
    expect(m.chamadas).toEqual([]);
  });

  it("falha ao devolver tenta de novo na rodada seguinte", async () => {
    const c = conversa({ marca: marca({ faltas: 1 }) });
    const { m, rodar } = mundo({ conversas: [c] });
    m.devolucao = "falhou";
    expect(await rodar()).toMatchObject({ devolvidas: 0, falhas: 1 });
    m.devolucao = "devolvida";
    expect(await rodar()).toMatchObject({ devolvidas: 1 });
  });

  it("sem o endereço da conversa no WhatsApp, pula sem erro", async () => {
    const { rodar } = mundo({ conversas: [conversa({ chatId: null })] });
    expect(await rodar()).toEqual({ postas: 0, tiradas: 0, devolvidas: 0, falhas: 0 });
  });
});
