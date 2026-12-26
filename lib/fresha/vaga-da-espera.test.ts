import { describe, expect, it } from "vitest";

import { rodarVagas, textoDaVaga, type EsperaNaAgenda, type LinhaDaEspera, type PortasDaVaga } from "./vaga-da-espera";

const MIN = 60_000;
/** 10h em Campo Grande, sábado 26/12. */
const DEZ_DA_MANHA = Date.parse("2026-12-26T14:00:00Z");
const vaga = (hora: string, dia = "2026-12-29", profissional = "Shirley") => ({
  profissional_id: profissional === "Shirley" ? "1" : "2",
  profissional,
  dia,
  hora,
});

function mundo(esperas: Partial<EsperaNaAgenda>[]) {
  const m = {
    agora: DEZ_DA_MANHA,
    esperas: esperas.map(
      (e, i): EsperaNaAgenda => ({
        espera_id: `e${i + 1}`,
        telefone: "+55 67 90000-0000",
        nome: `Cliente${i + 1}`,
        numero: "shirley",
        servicos: ["Corte de cabelo"],
        vagas: [],
        ...e,
      }),
    ),
    linhas: [] as LinhaDaEspera[],
    enviadas: [] as string[],
    respondeu: false,
    envio: { ok: true } as Awaited<ReturnType<PortasDaVaga["enviar"]>>,
    comEquipe: new Set<string>(),
  };
  const portas: PortasDaVaga = {
    agora: () => new Date(m.agora),
    esperas: async () => structuredClone(m.esperas),
    linhas: async () => m.linhas.filter((l) => l.status !== "encerrada"),
    criar: async (novas) => {
      m.linhas.push(...novas.map((n) => ({ ...n, id: `l-${n.espera_id}` })));
    },
    gravar: async (linha, campos) => {
      Object.assign(linha, campos);
    },
    respondeu: async () => m.respondeu,
    podeFalar: async (e) => !m.comEquipe.has(e.espera_id),
    enviar: async (_l, e, _v, texto) => {
      if (m.envio.ok) m.enviadas.push(`${e.espera_id}: ${texto}`);
      return m.envio;
    },
  };
  return {
    m,
    rodar: () => rodarVagas(portas),
    /** Uma rodada, e o relógio anda. */
    async passar(minutos: number) {
      for (let i = 0; i < minutos; i += 5) {
        await rodarVagas(portas);
        m.agora += 5 * MIN;
      }
    },
    abrir(...vagas: ReturnType<typeof vaga>[]) {
      for (const e of m.esperas) e.vagas = vagas;
    },
  };
}

describe("aviso de vaga da lista de espera", () => {
  it("o que já estava livre quando a rotina começou não gera mensagem", async () => {
    const { m, passar } = mundo([{ vagas: [vaga("10:00")] }]);
    await passar(30);
    expect(m.enviadas).toEqual([]);
  });

  it("vagou um horário: avisa a primeira da fila, uma vez", async () => {
    const { m, passar, abrir } = mundo([{}, {}]);
    await passar(5);
    abrir(vaga("10:00"));
    await passar(15);
    expect(m.enviadas).toHaveLength(1);
    expect(m.enviadas[0]).toContain("e1: ");
    expect(m.enviadas[0]).toContain("*terça-feira, dia 29/12, às 10h*");
    expect(m.linhas[0]).toMatchObject({ status: "oferecida", oferta: "1|2026-12-29|10:00" });
  });

  it("vaga que aparece em uma leitura só não vale: pode ser remarcação no meio", async () => {
    const { m, passar, abrir } = mundo([{}]);
    await passar(5);
    abrir(vaga("10:00"));
    await passar(5);
    abrir();
    await passar(15);
    expect(m.enviadas).toEqual([]);
  });

  it("dia que acabou de entrar na janela de consulta não é vaga nova", async () => {
    const { m, passar, abrir } = mundo([{}]);
    await passar(5);
    abrir(vaga("10:00", "2027-01-25"));
    await passar(30);
    expect(m.enviadas).toEqual([]);
  });

  it("horário quebrado que surge porque alguém marcou ao lado não é vaga nova", async () => {
    const { m, passar, abrir } = mundo([{ vagas: [vaga("15:00"), vaga("15:30"), vaga("16:00")] }]);
    await passar(5);
    abrir(vaga("15:45"), vaga("16:00"));
    await passar(30);
    expect(m.enviadas).toEqual([]);
  });

  it("cancelamento encostado num horário já livre conta", async () => {
    const { m, passar, abrir } = mundo([{ vagas: [vaga("16:00")] }]);
    await passar(5);
    abrir(vaga("15:00"), vaga("15:30"), vaga("16:00"));
    await passar(15);
    expect(m.enviadas).toHaveLength(1);
    expect(m.enviadas[0]).toContain("às 15h*");
  });

  it("espera 30 minutos antes de chamar a próxima", async () => {
    const { m, passar, abrir } = mundo([{}, {}]);
    await passar(5);
    abrir(vaga("10:00"));
    await passar(10);
    expect(m.enviadas).toHaveLength(1);
    await passar(25);
    expect(m.enviadas).toHaveLength(1);
    await passar(10);
    expect(m.enviadas).toHaveLength(2);
    expect(m.enviadas[1]).toContain("e2: ");
  });

  it("uma por vez também entre os dois números", async () => {
    const { m, passar } = mundo([{}, { numero: "salao" }]);
    await passar(5);
    m.esperas[0]!.vagas = [vaga("10:00")];
    m.esperas[1]!.vagas = [vaga("14:00", "2026-12-30", "Maju")];
    await passar(30);
    expect(m.enviadas).toHaveLength(1);
  });

  it("ela respondeu: dá até uma hora para fechar com a assistente", async () => {
    const { m, passar, abrir } = mundo([{}, {}]);
    await passar(5);
    abrir(vaga("10:00"));
    await passar(10);
    m.respondeu = true;
    await passar(40);
    expect(m.enviadas).toHaveLength(1);
    await passar(25);
    expect(m.enviadas).toHaveLength(2);
  });

  it("a vaga foi preenchida: ninguém mais é chamado para ela", async () => {
    const { m, passar, abrir } = mundo([{}, {}]);
    await passar(5);
    abrir(vaga("10:00"));
    await passar(10);
    abrir();
    await passar(60);
    expect(m.enviadas).toHaveLength(1);
  });

  it("quem saiu da lista encerra e libera a fila", async () => {
    const { m, passar, abrir } = mundo([{}, {}]);
    await passar(5);
    abrir(vaga("10:00"), vaga("14:00"));
    await passar(10);
    m.esperas.shift();
    m.esperas[0]!.vagas = [vaga("14:00")];
    await passar(5);
    expect(m.linhas[0]!.status).toBe("encerrada");
    expect(m.enviadas).toHaveLength(2);
    expect(m.enviadas[1]).toContain("às 14h");
  });

  it("não insiste com a mesma cliente sobre o mesmo dia", async () => {
    const { m, passar, abrir } = mundo([{}]);
    await passar(5);
    abrir(vaga("10:00"), vaga("10:30"), vaga("11:00"));
    await passar(180);
    expect(m.enviadas).toHaveLength(1);
  });

  it("nem manda duas ofertas no mesmo dia, mesmo de dias diferentes", async () => {
    const { m, passar, abrir } = mundo([{}]);
    await passar(5);
    abrir(vaga("10:00"), vaga("10:00", "2026-12-30"));
    await passar(180);
    expect(m.enviadas).toHaveLength(1);
  });

  it("de madrugada só anota; a mensagem sai às 8h", async () => {
    const { m, passar, abrir } = mundo([{}]);
    m.agora = Date.parse("2026-12-27T02:00:00Z"); // 22h
    await passar(5);
    abrir(vaga("10:00"));
    await passar(60);
    expect(m.enviadas).toEqual([]);
    m.agora = Date.parse("2026-12-27T12:00:00Z"); // 8h
    await passar(5);
    expect(m.enviadas).toHaveLength(1);
  });

  it("não oferece horário a menos de 2 horas", async () => {
    const { m, passar, abrir } = mundo([{}]);
    await passar(5);
    abrir(vaga("11:30", "2026-12-26"));
    await passar(20);
    expect(m.enviadas).toEqual([]);
  });

  it("cliente com a equipe ou sem telefone é pulada, e a próxima recebe", async () => {
    const { m, passar, abrir } = mundo([{}, { telefone: null }, {}]);
    m.comEquipe.add("e1");
    await passar(5);
    abrir(vaga("10:00"));
    await passar(15);
    expect(m.enviadas).toHaveLength(1);
    expect(m.enviadas[0]).toContain("e3: ");
  });

  it("envio que falhou não trava a fila nem se repete com ela", async () => {
    const { m, passar, abrir } = mundo([{}, {}]);
    await passar(5);
    abrir(vaga("10:00"));
    m.envio = { ok: false, motivo: "numero_sem_whatsapp" };
    await passar(10);
    m.envio = { ok: true };
    await passar(10);
    expect(m.enviadas).toHaveLength(1);
    expect(m.enviadas[0]).toContain("e2: ");
  });
});

describe("texto", () => {
  it("diz com quem, quando e para quê, e pergunta", () => {
    const t = textoDaVaga({ nome: "Ana", servicos: ["Corte de cabelo", "Tratamento"], numero: "salao" }, vaga("14:30", "2026-12-30", "Maju"));
    expect(t).toContain("Ana");
    expect(t).toContain("com a Maju na *quarta-feira, dia 30/12, às 14h30*, para corte de cabelo e tratamento");
    expect(t).toContain("Posso reservar para você?");
  });
  it("sábado é no sábado", () => {
    expect(textoDaVaga({ nome: "", servicos: ["Detox"], numero: "salao" }, vaga("09:00", "2027-01-02", "Ana"))).toContain("no *sábado, dia 02/01, às 9h*");
  });
});
