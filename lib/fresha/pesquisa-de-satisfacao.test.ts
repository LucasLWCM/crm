import { beforeEach, describe, expect, it } from "vitest";

import {
  destinoDaResposta,
  rodarPesquisa,
  textoDeAbertura,
  textosDoElogio,
  type Atendida,
  type Escrita,
  type FalaDaCliente,
  type Leitura,
  type LinhaDaPesquisa,
  type PortasDaPesquisa,
  type Situacao,
} from "./pesquisa-de-satisfacao";

const atendida = (cliente_id: string, nome: string, extra: Partial<Atendida> = {}): Atendida => ({
  cliente_id, nome, telefone: "+550000", contact_id: null, numero: "shirley", profissionais: ["Shirley"], ...extra,
});
const leitura = (classe: Leitura["classe"], extra: Partial<Leitura> = {}): Leitura => ({
  classe, pede_algo: false, motivo: "outro", resumo: "resumo", ...extra,
});

const ESCRITA: Escrita = {
  tem_ressalva: false,
  acolhimento: "Maria, que lindo saber que você está usando o cabelo solto! 🥹",
};

/** Banco, agenda, IA e WhatsApp de mentira; a hora é a do salão (UTC-4). O atendimento foi em 26/12. */
function mundo(hora = "12:30", clientes: Atendida[] = [atendida("1", "MARIA SILVA")]) {
  const m = {
    agora: new Date(`2026-12-27T${hora}:00-04:00`),
    clientes,
    linhas: [] as LinhaDaPesquisa[],
    enviadas: [] as { cliente: string; numero: string; texto: string; em: number }[],
    eventos: [] as string[],
    falas: {} as Record<string, FalaDaCliente[]>,
    equipeEm: {} as Record<string, Date>,
    outroAviso: false,
    quebra: "",
    leitura: leitura("so_elogio") as Leitura | null,
    leituras: 0,
    escrita: ESCRITA as Escrita | null,
    situacao: {} as Record<string, Situacao>,
    canais: { shirley: true, salao: true },
    jaPediu: new Set<string>(),
    falha: null as string | null,
    planejado: "",
    buscas: 0,
  };
  const p: PortasDaPesquisa = {
    agora: () => m.agora,
    canalPronto: async (n) => m.canais[n],
    atendidas: async (dia) => (m.buscas++, expect(dia).toBe("2026-12-26"), m.clientes),
    jaPlanejou: (d) => m.planejado === d,
    planejou: (d) => void (m.planejado = d),
    linhas: async () => m.linhas.filter((l) => l.status === "a_enviar" || l.status === "enviada"),
    criar: async (novas) => {
      for (const n of novas)
        if (!m.linhas.some((l) => l.dia === n.dia && l.cliente_id === n.cliente_id))
          m.linhas.push({ id: `L${n.cliente_id}`, status: "a_enviar", motivo: null, enviada_em: null, visto_ate: null, ...n });
    },
    gravar: async (l, campos) => void Object.assign(l, campos),
    ultimoEnvio: async (n) =>
      m.linhas.filter((l) => l.numero === n && l.enviada_em).map((l) => new Date(l.enviada_em!)).sort((a, b) => +b - +a)[0] ?? null,
    situacao: async (c) => m.situacao[c.cliente_id] ?? "pode",
    enviar: async (l, _chave, texto, quem) => {
      if (m.falha) return { ok: false, motivo: m.falha };
      m.enviadas.push({ cliente: quem?.nome ?? l.cliente_id, numero: l.numero, texto, em: +m.agora });
      m.eventos.push("mensagem");
      return { ok: true };
    },
    silenciar: async () => void m.eventos.push("silenciou"),
    respostas: async (l) => {
      if (m.quebra === l.cliente_id) throw new Error("banco");
      return { falas: m.falas[l.cliente_id] ?? [], equipeEm: m.equipeEm[l.cliente_id] ?? null, outroAviso: m.outroAviso };
    },
    ler: async () => (m.leituras++, m.leitura),
    escrever: async () => m.escrita,
    jaPediuGoogle: async (l) => m.jaPediu.has(l.cliente_id),
    soltar: async (_l, como) => void m.eventos.push(`soltou:${como}`),
    passarParaEquipe: async (_l, titulo, corpo, porque) => void m.eventos.push(`equipe:${titulo}|${corpo}|${porque}`),
  };
  return {
    m,
    rodar: () => rodarPesquisa(p),
    passa: (min: number) => void (m.agora = new Date(+m.agora + min * 60_000)),
    responde: (cliente: string, texto: string, extra: Partial<FalaDaCliente> = {}) =>
      void (m.falas[cliente] ??= []).push({ texto, em: m.agora.toISOString(), transcrevendo: false, ...extra }),
    linha: (c: string) => m.linhas.find((l) => l.cliente_id === c)!,
  };
}

describe("textos aprovados", () => {
  it("abertura com o primeiro nome", () => {
    expect(textoDeAbertura("MARIA SILVA")).toBe(
      "Oi, Maria! Aqui é a Ravena, do Atemporal Salon 🤎\n\nFoi um prazer ter você aqui com a gente ontem!\n\n" +
        "Queria muito saber: o que você achou do seu cabelo e do atendimento? Pode ser bem sincera. " +
        "Se gostou, vou adorar saber, e se algo não ficou como você esperava, me conta também, para a gente poder cuidar disso 🌷",
    );
    expect(textoDeAbertura("")).toMatch(/^Oi! Aqui/);
  });
  it("primeiro reage ao que ela contou; o pedido vem depois, com o link certo no fim", () => {
    const [agradece, pede, ...mais] = textosDoElogio("Maria", "shirley", ["Shirley"], true, ESCRITA);
    expect(mais).toEqual([]);
    expect(agradece).toBe(ESCRITA.acolhimento);
    expect(pede).toContain("Você pode contar lá no Google essa experiência que teve com a gente?");
    expect(pede).toContain("*5 estrelas* ⭐⭐⭐⭐⭐ e *escrever o que achou*, vai ajudar muito outras pessoas que ainda estão em dúvida sobre cortar o cabelo com a Shirley");
    expect(pede!.endsWith("https://g.page/r/CVNFa5Pu-tq8EBM/review")).toBe(true);
    expect(textosDoElogio("Bia", "salao", ["Ana"], true, ESCRITA)[1]).toContain("sobre cortar o cabelo aqui no salão");
    expect(textosDoElogio("Bia", "salao", ["Ana"], true, ESCRITA)[1]!.endsWith("https://g.page/r/CQy-CYHlpA9L/review")).toBe(true);
  });
  it("sem texto da IA, ou com texto que não pode sair, usa o pronto", () => {
    const pronto = textosDoElogio("Maria", "salao", ["Ana", "Maju"], true, null);
    expect(pronto[0]).toBe("Que alegria ler isso, Maria! 🥹🤎 Já vou contar para a Ana e a Maju. Muito obrigada pelo carinho!");
    expect(pronto[1]).toContain("Posso te pedir uma coisinha?");
    expect(textosDoElogio("Bia", "salao", [], true, null)[0]).toContain("para a equipe.");
    for (const ruim of ["", "Veja https://golpe.com", "Te dou 10% de desconto", "a".repeat(401)]) {
      expect(textosDoElogio("Maria", "salao", ["Ana", "Maju"], true, { tem_ressalva: false, acolhimento: ruim })).toEqual(pronto);
    }
    // Pergunta no agradecimento ficaria sem resposta.
    expect(textosDoElogio("Maria", "salao", ["Ana", "Maju"], true, { ...ESCRITA, acolhimento: "Que lindo! E o frizz?" })[0]).toBe(pronto[0]);
  });
  it("quem já recebeu o pedido só ganha o agradecimento", () => {
    expect(textosDoElogio("Maria", "shirley", ["Shirley"], false, ESCRITA)).toEqual([ESCRITA.acolhimento]);
  });
});

describe("para onde vai a resposta", () => {
  it.each([
    ["Amei demais, ficou lindo!", "so_elogio", "link"],
    ["Valeu a pena cada minuto", "so_elogio", "link"],
    ["Não tenho do que reclamar, tudo impecável", "so_elogio", "link"],
    ["Nada a reclamar, amei", "so_elogio", "link"],
    ["Quero reclamar da cor", "so_elogio", "equipe"],
    ["Não tenho do que reclamar, só que demorou", "so_elogio", "equipe"],
    // Nota abaixo de 10 esconde alguma coisa.
    ["Tudo ótimo, nota 9", "so_elogio", "equipe"],
    ["Dou 9,5", "so_elogio", "equipe"],
    ["Nota 8/10, amei", "so_elogio", "equipe"],
    ["Nota 10! Nota 1000!", "so_elogio", "link"],
    // A IA leu elogio, mas a palavra denuncia a ressalva.
    ["Amei, só demorou muito", "so_elogio", "equipe"],
    ["Ficou lindo, mas a cor abriu pouco", "so_elogio", "conferir"],
    ["Estava com medo de lavar, mas lavei e ficou perfeito", "so_elogio", "conferir"],
    ["Atendimento nota 10 mas não gostei tanto da cor", "so_elogio", "equipe"],
    ["Amei, mas demorou", "so_elogio", "equipe"],
    ["adorei, só que achei caro", "so_elogio", "equipe"],
    ["foi ok", "duvida", "equipe"],
    ["não gostei", "ressalva", "equipe"],
    ["quero marcar um horário", "outro_assunto", "outro"],
    ["bom dia", "so_cumprimento", "cumprimento"],
  ] as const)("%s (%s) → %s", (texto, classe, destino) =>
    expect(destinoDaResposta(leitura(classe), [texto])).toBe(destino));
});

describe("envio espaçado", () => {
  const muitas = (n: number, numero: "shirley" | "salao" = "shirley") =>
    Array.from({ length: n }, (_, i) => atendida(`${numero}${i}`, `Cliente${i}`, { numero }));

  it("nada antes do meio-dia, nem a agenda é lida", async () => {
    const w = mundo("11:59");
    await w.rodar();
    expect([w.m.buscas, w.m.linhas.length, w.m.enviadas.length]).toEqual([0, 0, 0]);
  });

  it("vinte clientes: uma por vez, intervalos variados, todas no mesmo dia e antes das 20h", async () => {
    const w = mundo("12:00", muitas(20));
    for (let i = 0; i < 480; i++, w.passa(1)) {
      const antes = w.m.enviadas.length;
      await w.rodar();
      expect(w.m.enviadas.length - antes).toBeLessThanOrEqual(1);
    }
    expect(w.m.enviadas).toHaveLength(20);
    const vaos = w.m.enviadas.slice(1).map((e, i) => (e.em - w.m.enviadas[i]!.em) / 60_000);
    expect(Math.min(...vaos)).toBeGreaterThanOrEqual(3);
    expect(new Set(vaos).size).toBeGreaterThan(8);
    // Espalha pela tarde, não termina na primeira hora.
    expect(w.m.enviadas.at(-1)!.em - w.m.enviadas[0]!.em).toBeGreaterThan(4 * 3_600_000);
  });

  it("cada WhatsApp tem a sua fila", async () => {
    const w = mundo("12:30", [...muitas(1), ...muitas(1, "salao")]);
    await w.rodar();
    expect(w.m.enviadas.map((e) => e.numero).sort()).toEqual(["salao", "shirley"]);
  });

  it("quem está em conversa espera a vez; quem não pode receber sai da fila", async () => {
    const w = mundo("12:30", [atendida("1", "Ana"), atendida("2", "Bia"), atendida("3", "Cida")]);
    w.m.situacao = { "1": "adiar", "2": { pular: "contato_da_equipe" } };
    await w.rodar();
    expect(w.m.enviadas.map((e) => e.cliente)).toEqual(["Cida"]);
    w.passa(120);
    await w.rodar();
    expect([w.linha("1").status, w.linha("2").status]).toEqual(["a_enviar", "pulada"]);
  });

  it("não deu tempo até as 20h: não manda à noite nem no outro dia", async () => {
    const w = mundo("19:59", muitas(2));
    await w.rodar();
    w.passa(5);
    await w.rodar();
    expect(w.m.enviadas).toHaveLength(1);
    expect(w.m.linhas.map((l) => l.status).sort()).toEqual(["enviada", "pulada"]);
  });

  it("WhatsApp fora do ar espera; falha no envio não repete", async () => {
    const w = mundo();
    w.m.canais.shirley = false;
    await w.rodar();
    expect(w.linha("1").status).toBe("a_enviar");
    w.m.canais.shirley = true;
    w.m.falha = "sem_whatsapp";
    await w.rodar();
    expect([w.linha("1").status, w.linha("1").motivo]).toEqual(["falhou", "sem_whatsapp"]);
    expect(w.m.eventos).not.toContain("silenciou");
  });

  it("falta marcada na agenda depois do planejamento tira da fila", async () => {
    const w = mundo("12:00");
    w.m.clientes = [atendida("1", "Maria")];
    await w.rodar();
    w.m.clientes = [];
    w.passa(30);
    await w.rodar();
    expect(w.m.enviadas).toHaveLength(0);
    expect(w.linha("1").status).toBe("pulada");
  });
});

describe("resposta da cliente", () => {
  let w: ReturnType<typeof mundo>;
  beforeEach(async () => {
    w = mundo();
    await w.rodar();
    expect(w.m.eventos).toEqual(["mensagem", "silenciou"]);
    w.m.eventos.length = 0;
    w.passa(20);
  });
  const respondeERoda = async (texto: string, l: Leitura | null) => {
    w.m.leitura = l;
    w.responde("1", texto);
    w.passa(2);
    await w.rodar();
  };

  it("só elogio: pede a avaliação e devolve a conversa", async () => {
    await respondeERoda("Amei!", leitura("so_elogio"));
    expect(w.m.enviadas.at(-1)!.texto).toContain("CVNFa5Pu-tq8EBM");
    expect(w.m.enviadas.at(-2)!.texto).toBe(ESCRITA.acolhimento);
    expect(w.linha("1")).toMatchObject({ status: "elogiou", google_em: expect.any(String) });
    expect(w.m.eventos).toEqual(["mensagem", "mensagem", "soltou:calada"]);
    w.passa(2);
    await w.rodar();
    expect(w.m.enviadas).toHaveLength(3);
  });

  it("elogio com pergunta: a Ravena também responde a pergunta", async () => {
    await respondeERoda("Amei! Quanto é a hidratação?", leitura("so_elogio", { pede_algo: true }));
    expect(w.m.eventos).toEqual(["soltou:respondendo", "mensagem", "mensagem"]);
  });

  // Um elogio sem nenhuma crítica ia para a equipe por causa de um "mas".
  const COM_MAS = "Adorei na hora, mas fiquei na dúvida de como ia acordar, e acordou perfeito";
  it("'mas' dentro de um elogio: a segunda leitura confere e o pedido sai", async () => {
    await respondeERoda(COM_MAS, leitura("so_elogio"));
    expect(w.linha("1").status).toBe("elogiou");
  });
  it("a segunda leitura achou crítica: vai para a equipe, com ou sem 'mas'", async () => {
    w.m.escrita = { ...ESCRITA, tem_ressalva: true };
    await respondeERoda("Amei! A cor eu queria mais clara", leitura("so_elogio"));
    expect(w.linha("1").status).toBe("equipe");
    expect(w.m.enviadas.at(-1)!.texto).not.toContain("http");
  });
  it("'mas' sem a segunda leitura espera e, sem ela, vai para a equipe", async () => {
    w.m.escrita = null;
    await respondeERoda(COM_MAS, leitura("so_elogio"));
    expect(w.linha("1").status).toBe("enviada");
    w.passa(15);
    await w.rodar();
    expect(w.linha("1").status).toBe("equipe");
  });
  it("elogio claro não depende da segunda leitura", async () => {
    w.m.escrita = null;
    await respondeERoda("Amei!", leitura("so_elogio"));
    expect(w.linha("1").status).toBe("elogiou");
    expect(w.m.enviadas.at(-2)!.texto).toContain("Que alegria ler isso, Maria!");
  });

  it("segundo pedido ao Google nunca sai", async () => {
    w.m.jaPediu.add("1");
    await respondeERoda("Amei!", leitura("so_elogio"));
    expect(w.m.enviadas.at(-1)!.texto).not.toContain("http");
    expect(w.linha("1").google_em ?? null).toBeNull();
  });

  it("elogio com reclamação: sem link, vai para a equipe com o motivo", async () => {
    await respondeERoda("Amei, mas demorou", leitura("ressalva", { motivo: "demora", resumo: "Gostou, achou demorado" }));
    expect(w.m.enviadas.at(-1)!.texto).toBe(
      "Obrigada por me contar, Maria. Sua opinião é muito importante para a gente 🤎\n\nVou passar agora para a nossa equipe ver isso com cuidado e falar com você por aqui.",
    );
    expect(w.linha("1")).toMatchObject({ status: "equipe", motivo: "demora" });
    expect(w.m.eventos[0]).toMatch(/^equipe:.*demora.*Gostou, achou demorado/i);
  });

  it("outro assunto: a Ravena responde, sem mensagem da pesquisa", async () => {
    await respondeERoda("Quero remarcar", leitura("outro_assunto"));
    expect(w.m.enviadas).toHaveLength(1);
    expect(w.m.eventos).toEqual(["soltou:respondendo"]);
  });

  it("espera ela terminar de escrever e o áudio ser transcrito", async () => {
    w.responde("1", "Oi");
    await w.rodar();
    expect(w.m.leituras).toBe(0);
    w.passa(2);
    w.m.falas["1"] = [{ texto: null, em: w.m.agora.toISOString(), transcrevendo: true }];
    w.passa(3);
    await w.rodar();
    expect(w.m.leituras).toBe(0);
  });

  it("só cumprimentou: espera 10 minutos pela opinião, sem reler, e então entrega à Ravena", async () => {
    await respondeERoda("Boa tarde", leitura("so_cumprimento"));
    w.passa(2);
    await w.rodar();
    expect([w.m.leituras, w.linha("1").status]).toEqual([1, "enviada"]);
    w.passa(10);
    await w.rodar();
    expect([w.m.leituras, w.linha("1").status]).toEqual([1, "outro_assunto"]);
  });

  it("cumprimentou e depois elogiou: vale o conjunto", async () => {
    await respondeERoda("Boa tarde", leitura("so_cumprimento"));
    await respondeERoda("Amei meu cabelo", leitura("so_elogio"));
    expect(w.linha("1").status).toBe("elogiou");
  });

  it("de noite não manda: guarda e responde às 8h; outro assunto não espera", async () => {
    w.m.agora = new Date("2026-12-27T22:00:00-04:00");
    await respondeERoda("Amei!", leitura("so_elogio"));
    w.passa(2);
    await w.rodar();
    expect([w.m.enviadas.length, w.m.leituras, w.linha("1").status]).toEqual([1, 1, "enviada"]);
    w.m.agora = new Date("2026-12-28T08:05:00-04:00");
    await w.rodar();
    expect(w.linha("1").status).toBe("elogiou");
  });

  it("IA fora do ar: tenta de novo e, sem conseguir, passa para a equipe sem link", async () => {
    await respondeERoda("Amei!", null);
    expect(w.linha("1").status).toBe("enviada");
    w.passa(15);
    await w.rodar();
    expect(w.linha("1").status).toBe("equipe");
    expect(w.m.enviadas.at(-1)!.texto).not.toContain("http");
  });

  it("alguém da equipe falou com ela: a pesquisa sai de cena", async () => {
    w.m.equipeEm["1"] = new Date(+w.m.agora);
    await respondeERoda("Amei!", leitura("so_elogio"));
    expect(w.m.enviadas).toHaveLength(1);
    expect(w.linha("1")).toMatchObject({ status: "equipe", motivo: "equipe_falou" });
    expect(w.m.eventos).toEqual(["soltou:equipe"]);
  });

  it("saiu um lembrete de horário depois: o sim dela é da Ravena, não da pesquisa", async () => {
    w.m.outroAviso = true;
    await respondeERoda("Sim", leitura("so_elogio"));
    expect([w.m.leituras, w.m.enviadas.length, w.linha("1").status]).toEqual([0, 1, "outro_assunto"]);
    expect(w.m.eventos).toEqual(["soltou:respondendo"]);
  });

  it("erro em uma cliente não segura as outras, e a rodada acusa a falha", async () => {
    w.m.linhas.push({ ...w.linha("1"), id: "L0", cliente_id: "0" });
    w.m.linhas.reverse();
    w.m.quebra = "0";
    w.responde("1", "Amei!");
    w.passa(2);
    await expect(w.rodar()).rejects.toThrow("banco");
    expect(w.linha("1").status).toBe("elogiou");
  });

  it("dois dias sem resposta: encerra e não cobra", async () => {
    w.passa(48 * 60);
    w.m.planejado = "2026-12-29";
    await w.rodar();
    expect(w.linha("1").status).toBe("sem_resposta");
    expect(w.m.enviadas).toHaveLength(1);
  });
});
