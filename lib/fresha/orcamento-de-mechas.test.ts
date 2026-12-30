import { beforeEach, describe, expect, it } from "vitest";

import {
  formatarOrcamento,
  interpretar,
  rodarOrcamentos,
  textoDaCliente,
  type LinhaDoOrcamento,
  type MensagemDaEquipe,
  type PortasDoOrcamento,
  type TesteDeMechas,
} from "./orcamento-de-mechas";

const teste = (cliente_id: string, nome: string, extra: Partial<TesteDeMechas> = {}): TesteDeMechas => ({
  cliente_id, nome, telefone: "+550000", dia: "2026-12-26", hora: "14:00", profissional: "Shirley", numero: "shirley", ...extra,
});

/** Banco, agenda e WhatsApp de mentira; a hora é a do salão (UTC-4). */
function mundo(hora = "18:00", testes: TesteDeMechas[] = [teste("1", "Maria Silva"), teste("2", "Bia Souza", { hora: "16:00", numero: "salao" })]) {
  const m = {
    agora: new Date(`2026-12-26T${hora}:00-04:00`),
    testes,
    cartoes: [] as TesteDeMechas[],
    linhas: [] as LinhaDoOrcamento[],
    inbox: [] as MensagemDaEquipe[],
    equipe: [] as { id: string; texto: string }[],
    clientes: [] as { cliente: string; texto: string }[],
    avisos: [] as string[],
    canais: { shirley: true, salao: true },
    falhaCliente: null as string | null,
    leiturasDaAgenda: 0,
    colhida: "",
    avisoNoMeio: false,
  };
  const enviados = new Set<string>();
  const p: PortasDoOrcamento = {
    agora: () => m.agora,
    canalPronto: async (n) => m.canais[n],
    testes: async () => (m.leiturasDaAgenda++, m.testes),
    cartoes: async () => m.cartoes,
    jaColheu: (r) => m.colhida === r,
    colheu: (r) => void (m.colhida = r),
    abertas: async () => m.linhas.filter((l) => ["pendente", "a_confirmar", "enviando"].includes(l.status)),
    criar: async (novas) => {
      for (const n of novas)
        if (!m.linhas.some((l) => l.dia === n.dia && l.cliente_id === n.cliente_id))
          m.linhas.push({ id: `L${m.linhas.length + 1}`, status: "pendente", orcamento: null, rodada: null, visto_ate: null, perguntas: [], ...n });
    },
    gravar: async (l, campos) => void Object.assign(l, campos),
    mensagens: async (desde) => m.inbox.filter((x) => x.em > desde),
    avisoDepoisDe: async () => m.avisoNoMeio,
    idPara: (l, chave) => `${l.id}/${chave}`,
    falarComEquipe: async (id, texto) => {
      if (!enviados.has(id)) m.equipe.push({ id, texto });
      enviados.add(id);
      return true;
    },
    falarComCliente: async (_l, t, texto) => {
      if (m.falhaCliente) return { ok: false, motivo: m.falhaCliente };
      m.clientes.push({ cliente: t.nome, texto });
      return { ok: true };
    },
    avisarCentral: async (titulo) => void m.avisos.push(titulo),
  };
  let n = 0;
  return {
    m,
    rodar: () => rodarOrcamentos(p),
    passa: (min: number) => void (m.agora = new Date(m.agora.getTime() + min * 60_000)),
    responde: (texto: string | null, citada: string | null = null, extra: Partial<MensagemDaEquipe> = {}) => {
      m.agora = new Date(m.agora.getTime() + 60_000);
      m.inbox.push({ id: `M${++n}`, texto, citada, em: m.agora.toISOString(), curtida: false, transcrevendo: false, ...extra });
    },
    linha: (cliente: string) => m.linhas.find((l) => l.cliente_id === cliente)!,
    ultima: () => m.equipe.at(-1)!,
  };
}

describe("o que a equipe quis dizer", () => {
  it.each([
    ["900", "valor"], ["R$ 1.200,00 com tratamento", "valor"], ["novecentos reais", "valor"], ["mil e duzentos", "valor"],
    ["não, é 950", "valor"], ["Sim", "sim"], ["pode mandar", "sim"], ["ok 👍", "sim"], ["Confirmo!", "sim"], ["👍", "sim"],
    ["não", "nao"], ["não precisa", "dispensa"], ["sem orçamento", "dispensa"], ["ela não veio", "dispensa"],
    ["pode, mas fala que inclui o corte", "outro"], ["bom dia", "outro"], ["", "outro"],
  ])("%s → %s", (texto, tipo) => expect(interpretar(texto)).toBe(tipo));

  it.each([
    ["900", "Mechas R$ 900"],
    ["1500 reais", "Mechas R$ 1.500"],
    ["R$ 1.200,50", "Mechas R$ 1.200,50"],
    ["Mechas 1500, fundo 200 e corte 250", "Mechas R$ 1.500\nAlteração de fundo R$ 200\nCorte com finalização R$ 250"],
    ["mechas: R$900\nalteração de fundo: R$150,00", "Mechas R$ 900\nAlteração de fundo R$ 150,00"],
    ["Mechas R$ 900\nCorte com finalização", "Mechas R$ 900\nCorte com finalização"],
    // A primeira resposta real, em 25/12/2026.
    [
      "Mechas 1580,00\nColoração raiz 250\nCorte 250\n\nGanha 2 tratamentos de brinde",
      "Mechas R$ 1.580,00\nColoração raiz R$ 250\nCorte com finalização R$ 250",
    ],
    ["mechas 900 fundo 150 coloração raiz 250", "Mechas R$ 900\nAlteração de fundo R$ 150\nColoração raiz R$ 250"],
    ["mechas 900 a 1100", "mechas 900 a 1100"],
    ["Mechas 900\nO tom a gente define no dia", "Mechas 900\nO tom a gente define no dia"],
    ["900 mais corte 250", "Mechas R$ 900\nCorte com finalização R$ 250"],
    // O que não é só procedimento e valor vai como foi escrito: quem confere é a equipe, na prévia.
    ["900 a 1100, depende do tom", "900 a 1100, depende do tom"],
    ["mechas 900 com o corte incluso", "mechas 900 com o corte incluso"],
    ["mechas novecentos reais", "mechas novecentos reais"],
  ])("%s → só os procedimentos citados", (texto, linhas) => expect(formatarOrcamento(texto)).toBe(linhas));

  it("a mensagem da cliente é a que o salão já usa", () => {
    expect(textoDaCliente(teste("1", "Maria Silva"), "Mechas R$ 900")).toBe(
      [
        "Oi, Maria! Aqui é a Ravena, do Atemporal Salon 🤎",
        "Como solicitado, irei encaminhar o orçamento referente aos procedimentos para a sua transformação.",
        "Mechas R$ 900",
        "Lembrando que você ganha 2 tratamentos de brinde 🎁 feitos no mesmo dia.",
        "Qual data você tem interesse em agendar?",
      ].join("\n\n"),
    );
  });
});

describe("cobrança", () => {
  let w: ReturnType<typeof mundo>;
  beforeEach(() => void (w = mundo()));

  it("fora das 9h e das 18h não lê a agenda nem cobra", async () => {
    for (const h of ["08:59", "12:00", "15:00", "21:00"]) {
      w = mundo(h);
      await w.rodar();
      expect([w.m.leiturasDaAgenda, w.m.equipe.length]).toEqual([0, 0]);
    }
  });

  it("uma mensagem por cliente, com nome, horário e profissional, uma vez por rodada", async () => {
    await w.rodar();
    w.passa(2);
    await w.rodar();
    expect(w.m.equipe).toHaveLength(2);
    expect(w.m.equipe[0]!.texto).toMatch(/Maria Silva[\s\S]*hoje às 14h, com a Shirley/);
  });

  it("o que não foi respondido volta na rodada seguinte, junto com os novos", async () => {
    await w.rodar();
    w.m.agora = new Date("2026-12-27T09:00:00-04:00");
    w.m.testes.push(teste("3", "Clara", { dia: "2026-12-26", hora: "18:00" }));
    await w.rodar();
    expect(w.m.equipe).toHaveLength(5);
    expect(w.m.equipe[2]!.texto).toMatch(/Ainda falta[\s\S]*Maria Silva[\s\S]*dia 26\/12 às 14h/);
  });

  it("muitos pendentes saem aos poucos, todos na mesma rodada", async () => {
    w = mundo("18:00", Array.from({ length: 7 }, (_, i) => teste(String(i), `C${i}`)));
    await w.rodar();
    expect(w.m.equipe).toHaveLength(5);
    await w.rodar();
    expect(w.m.equipe).toHaveLength(7);
  });

  it("com o WhatsApp da Shirley fora do ar, espera", async () => {
    w.m.canais.shirley = false;
    await w.rodar();
    expect(w.m.equipe).toHaveLength(0);
    w.m.canais.shirley = true;
    await w.rodar();
    expect(w.m.equipe).toHaveLength(2);
  });

  it("quem virou falta ou cancelamento na agenda deixa de ser cobrada", async () => {
    await w.rodar();
    w.m.testes = [w.m.testes[1]!];
    w.m.agora = new Date("2026-12-27T09:00:00-04:00");
    await w.rodar();
    expect(w.linha("1").status).toBe("dispensado");
    expect(w.m.equipe).toHaveLength(3);
  });
});

describe("cartão colocado à mão em Orçamento pendente", () => {
  const cartao = (extra: Partial<TesteDeMechas> = {}) =>
    teste("funil:9", "Joana Modelo", { telefone: "+5567911112222", hora: "", profissional: "", ...extra });
  let w: ReturnType<typeof mundo>;
  beforeEach(() => {
    w = mundo("18:00", []);
    w.m.cartoes = [cartao()];
  });

  it("pede o orçamento sem inventar dia nem profissional do teste", async () => {
    await w.rodar();
    expect(w.m.equipe).toHaveLength(1);
    expect(w.ultima().texto).toMatch(/orçamento de \*Joana Modelo\*[\s\S]*Orçamento pendente/);
    expect(w.ultima().texto).not.toMatch(/O teste foi|com a \./);
  });

  it("segue o mesmo caminho: prévia, sim, cliente; e não pergunta de novo depois de enviado", async () => {
    await w.rodar();
    w.responde("mechas 900", w.linha("funil:9").perguntas.at(-1)!);
    await w.rodar();
    expect(w.m.clientes).toHaveLength(0);
    w.responde("sim", w.linha("funil:9").perguntas.at(-1)!);
    await w.rodar();
    expect(w.m.clientes.map((c) => c.cliente)).toEqual(["Joana Modelo"]);
    const antes = w.m.equipe.length;
    w.m.agora = new Date("2026-12-27T09:00:00-04:00");
    await w.rodar();
    expect(w.m.equipe).toHaveLength(antes);
  });

  it("a mesma cliente na agenda e no funil é um pedido só, com ou sem o nono dígito", async () => {
    w.m.testes = [teste("1", "Joana", { telefone: "556711112222" })];
    await w.rodar();
    expect(w.m.linhas.map((l) => l.cliente_id)).toEqual(["1"]);
  });

  it("teste antigo ainda sem resposta também conta como o mesmo pedido", async () => {
    w.m.testes = [teste("1", "Joana", { telefone: "+5567911112222", dia: "2026-12-20" })];
    w.m.linhas.push({ id: "L0", cliente_id: "1", dia: "2026-12-20", status: "pendente", orcamento: null, rodada: null, visto_ate: null, perguntas: [] });
    await w.rodar();
    expect(w.m.linhas).toHaveLength(1);
  });

  it("saiu da coluna: para de pedir", async () => {
    await w.rodar();
    w.m.cartoes = [];
    w.m.agora = new Date("2026-12-27T09:00:00-04:00");
    await w.rodar();
    expect(w.linha("funil:9").status).toBe("dispensado");
    expect(w.m.equipe).toHaveLength(1);
  });
});

describe("resposta", () => {
  let w: ReturnType<typeof mundo>;
  beforeEach(async () => {
    w = mundo();
    await w.rodar();
  });
  const pedido = (cliente: string) => w.linha(cliente).perguntas.at(-1)!;

  it("valor em cima da mensagem: mostra a prévia, e a cliente só recebe depois do sim", async () => {
    w.responde("900", pedido("2"));
    await w.rodar();
    expect(w.m.clientes).toEqual([]);
    expect(w.ultima().texto).toMatch(/Bia Souza[\s\S]*R\$ 900/);
    w.responde("sim");
    await w.rodar();
    expect(w.m.clientes).toHaveLength(1);
    expect(w.m.clientes[0]!.cliente).toBe("Bia Souza");
    expect(w.m.clientes[0]!.texto).toMatch(/Oi, Bia![\s\S]*R\$ 900/);
    expect(w.linha("2").status).toBe("enviado");
    expect(w.linha("1").status).toBe("pendente");
    await w.rodar();
    expect(w.m.clientes).toHaveLength(1);
  });

  it("valor solto com duas pendentes: pergunta de quem é e não adivinha", async () => {
    w.responde("900");
    await w.rodar();
    expect(w.ultima().texto).toMatch(/em cima da mensagem/);
    expect(w.m.linhas.map((l) => l.status)).toEqual(["pendente", "pendente"]);
  });

  it("valor solto com uma pendente só é dela", async () => {
    w.responde("não precisa", pedido("1"));
    w.responde("900");
    await w.rodar();
    expect(w.linha("1").status).toBe("dispensado");
    expect(w.linha("2")).toMatchObject({ status: "a_confirmar", orcamento: "Mechas R$ 900" });
  });

  it("sim solto com duas prévias: pergunta qual", async () => {
    w.responde("900", pedido("1"));
    w.responde("800", pedido("2"));
    w.responde("sim");
    await w.rodar();
    expect(w.m.clientes).toEqual([]);
    expect(w.ultima().texto).toMatch(/em cima da mensagem/);
  });

  it("um aviso saiu depois da prévia: o ok solto não manda o orçamento; em cima dela, manda", async () => {
    w.responde("900", pedido("1"));
    await w.rodar();
    w.m.avisoNoMeio = true;
    w.responde("ok");
    await w.rodar();
    expect(w.m.clientes).toEqual([]);
    expect(w.ultima().texto).toContain("em cima da mensagem");
    w.responde("sim", pedido("1"));
    await w.rodar();
    expect(w.m.clientes).toHaveLength(1);
  });

  it("corrigir troca o valor, e o sim na prévia antiga não vale", async () => {
    w.responde("900", pedido("1"));
    await w.rodar();
    const antiga = pedido("1");
    w.responde("não, é 950", antiga);
    await w.rodar();
    w.responde("sim", antiga);
    await w.rodar();
    expect(w.m.clientes).toEqual([]);
    w.responde("sim", pedido("1"));
    await w.rodar();
    expect(w.m.clientes[0]!.texto).toMatch(/\nMechas R\$ 950\n/);
  });

  it("não: volta a pedir o valor", async () => {
    w.responde("900", pedido("1"));
    w.responde("não");
    await w.rodar();
    expect(w.linha("1")).toMatchObject({ status: "pendente", orcamento: null });
    w.responde("950", pedido("1"));
    await w.rodar();
    expect(w.linha("1").orcamento).toBe("Mechas R$ 950");
  });

  it("curtida na prévia confirma; curtida no pedido não faz nada", async () => {
    w.responde(null, pedido("1"), { curtida: true });
    await w.rodar();
    expect(w.linha("1").status).toBe("pendente");
    w.responde("900", pedido("1"));
    await w.rodar();
    w.responde(null, pedido("1"), { curtida: true });
    await w.rodar();
    expect(w.linha("1").status).toBe("enviado");
  });

  it("áudio ainda sendo transcrito espera, sem perder a vez", async () => {
    w.responde(null, pedido("1"), { transcrevendo: true });
    await w.rodar();
    expect(w.m.equipe).toHaveLength(2);
    Object.assign(w.m.inbox[0]!, { texto: "novecentos reais", transcrevendo: false });
    await w.rodar();
    expect(w.linha("1").orcamento).toBe("novecentos reais");
  });

  it("resposta sem valor em cima do pedido: explica; conversa solta: ignora", async () => {
    w.responde("vou ver", pedido("1"));
    w.responde("bom dia");
    await w.rodar();
    expect(w.m.equipe).toHaveLength(3);
    expect(w.ultima().texto).toMatch(/não precisa/);
  });

  it("de noite guarda, e manda às 8h", async () => {
    w.m.agora = new Date("2026-12-26T22:30:00-04:00");
    w.responde("900", pedido("1"));
    w.responde("sim");
    await w.rodar();
    expect(w.m.clientes).toEqual([]);
    expect(w.ultima().texto).toMatch(/8h/);
    w.m.agora = new Date("2026-12-27T08:01:00-04:00");
    await w.rodar();
    expect(w.m.clientes).toHaveLength(1);
  });

  it("não conseguiu mandar: avisa quem respondeu e a Central, e não insiste", async () => {
    w.m.falhaCliente = "envio_recusado";
    w.responde("900", pedido("1"));
    w.responde("sim");
    await w.rodar();
    await w.rodar();
    expect(w.linha("1").status).toBe("falhou");
    expect(w.ultima().texto).toMatch(/Não consegui/);
    expect(w.m.avisos).toHaveLength(1);
  });

  it("cliente sem telefone: avisa em vez de tentar", async () => {
    w.m.testes[0]!.telefone = null;
    w.responde("900", pedido("1"));
    w.responde("sim");
    await w.rodar();
    expect(w.m.clientes).toEqual([]);
    expect(w.linha("1").status).toBe("falhou");
  });

  it("sem resposta nova, a rodada não lê a agenda", async () => {
    const antes = w.m.leiturasDaAgenda;
    w.m.agora = new Date("2026-12-26T22:00:00-04:00");
    await w.rodar();
    expect(w.m.leiturasDaAgenda).toBe(antes);
  });
});
