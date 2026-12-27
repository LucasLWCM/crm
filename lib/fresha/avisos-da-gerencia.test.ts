import { describe, expect, it } from "vitest";

import { motivoCurto } from "@/lib/escalacao/motivo-curto";

import { rodarAvisos, textoDoAviso, type AvisoPendente } from "./avisos-da-gerencia";

const aviso = (extra: Partial<AvisoPendente> = {}): AvisoPendente => ({
  id: "A1", problema: null, nome: "Maria Teste", telefone: "+5567999990000", numero: "salao",
  porque: "Ela quer penteado e maquiagem, que são com a equipe.", ...extra,
});

function mundo(hora: string, pendentes: AvisoPendente[], canal = true) {
  const enviados: string[] = [];
  return {
    enviados,
    rodar: () =>
      rodarAvisos({
        agora: () => new Date(`2026-12-29T${hora}:00-04:00`),
        canalPronto: async () => canal,
        pendentes: async () => pendentes.filter((x) => !enviados.includes(x.id)),
        enviar: async (id) => (enviados.push(id), true),
      }),
  };
}

describe("aviso à gerência", () => {
  it("foi para atendente: quem, onde, por quê e o contato", () => {
    expect(textoDoAviso(aviso())).toBe(
      "🔔 *Maria Teste* foi para atendente no WhatsApp do salão e está aguardando atendimento.\n\n" +
        "*Motivo:* Ela quer penteado e maquiagem, que são com a equipe.\n\nContato: +55 67 99999-0000",
    );
    expect(textoDoAviso(aviso({ nome: null, telefone: null, numero: "shirley" }))).toMatch(/^🔔 \*Uma cliente\* .* da Shirley (?!.*Contato)/s);
  });

  it("problema com um horário", () => {
    expect(textoDoAviso(aviso({ problema: "Confirmar o horário de 26/12 às 10h", porque: "Ela respondeu, mas não ficou confirmado." }))).toBe(
      "🔔 *Confirmar o horário de 26/12 às 10h*\nCliente: Maria Teste\n\nEla respondeu, mas não ficou confirmado.\n\nContato: +55 67 99999-0000",
    );
  });

  it("no máximo três por rodada, cada um uma vez", async () => {
    const w = mundo("10:00", ["1", "2", "3", "4"].map((id) => aviso({ id })));
    expect(await w.rodar()).toEqual({ avisos: 3, falhas: 0 });
    await w.rodar();
    await w.rodar();
    expect(w.enviados).toEqual(["1", "2", "3", "4"]);
  });

  it.each([["06:59", 0], ["07:00", 1], ["21:59", 1], ["22:00", 0]])("às %s saem %i", async (hora, n) => {
    const w = mundo(hora, [aviso()]);
    await w.rodar();
    expect(w.enviados).toHaveLength(n);
  });

  it("WhatsApp fora do ar: espera", async () => {
    const w = mundo("10:00", [aviso()], false);
    await w.rodar();
    expect(w.enviados).toEqual([]);
  });
});

describe("motivo curto", () => {
  const base = { content: null, title: null, motivo_codigo: "requested_human" } as const;
  it("usa o que quem passou escreveu; sem isso, a frase do motivo", () => {
    expect(motivoCurto({ ...base, content: "A equipe precisa\nconfirmar o preço." })).toBe("A equipe precisa confirmar o preço.");
    expect(motivoCurto({ ...base, title: "Trocar o horário" })).toBe("O cliente pediu para falar com uma pessoa: Trocar o horário");
    expect(motivoCurto(base)).toBe("O cliente pediu para falar com uma pessoa");
  });
  it("texto comprido fica nas frases que cabem, ou nas palavras que cabem", () => {
    const frase = "A cliente quer remarcar para a semana que vem e a agenda está fechada nesses dias.";
    expect(motivoCurto({ ...base, content: `${frase} ${frase} ${frase} ${frase}` })).toBe(`${frase} ${frase}`);
    const corrido = motivoCurto({ ...base, content: "palavra ".repeat(60) });
    expect(corrido.length).toBeLessThanOrEqual(221);
    expect(corrido.endsWith("palavra…")).toBe(true);
  });
});
