import { describe, expect, it } from "vitest";

import type { MensagemDaEquipe } from "./orcamento-de-mechas";
import {
  pareceOrdem,
  rodarOrdens,
  type EventoDaAgenda,
  type Ordem,
  type Pedido,
  type PortasDasOrdens,
} from "./ordens-do-gerente";

const HOJE = "2026-12-29"; // terça-feira
const ev = (id: string, hora: string, nome: string, extra: Partial<EventoDaAgenda> = {}): EventoDaAgenda => ({
  appointmentId: id, customerId: `c-${nome}`, customerName: nome, customerPhone: "+5500", start: `${HOJE}T${hora}:00`,
  serviceName: "Corte de cabelo", systemStatus: "UNCONFIRMED", ...extra,
});
const VAZIO: Pedido = {
  tipo: "outro", dia: null, ate_dia: null, de: null, ate: null, cliente: null, hora_da_cliente: null,
  novo_dia: null, nova_hora: null, explicacao: null, outra_profissional: false,
};
const TARDE: Partial<Pedido> = { tipo: "desmarcar", dia: HOJE, de: "12:00", ate: "23:59", explicacao: "A Shirley teve um imprevisto de saúde." };

/** Agenda, banco, IA e WhatsApp de mentira; a hora é a do salão (UTC-4). */
function mundo(hora = "10:00") {
  const m = {
    agora: new Date(`${HOJE}T${hora}:00-04:00`),
    eventos: [ev("1", "09:00", "Lia Manhã"), ev("2", "14:00", "Maria Silva"), ev("3", "15:30", "Bia Souza"), ev("4", "16:00", "Maria Lima")],
    inbox: [] as MensagemDaEquipe[],
    ordens: [] as Ordem[],
    gerente: [] as { id: string; texto: string }[],
    clientes: [] as { cliente: string; texto: string }[],
    fechados: [] as string[],
    leituras: [] as { texto: string; anterior: Pedido | null }[],
    ia: [] as (Partial<Pedido> | null)[],
    orcamento: { perguntas: [] as string[], aberto: false, aConfirmar: false },
    recusa: null as string | null,
    semWhatsapp: [] as string[],
    naoCancela: [] as string[],
    agendaFora: false,
    respondeuEm: null as string | null,
    canal: true,
    ravena: [{ numero: "shirley" as const, iaDesligada: false }, { numero: "salao" as const, iaDesligada: false }],
    pendentes: 0,
    ravenaFora: false,
    avisoNoMeio: false,
  };
  let n = 0;
  const enviados = new Set<string>();
  const p: PortasDasOrdens = {
    agora: () => m.agora,
    esperar: async () => {},
    canalPronto: async () => m.canal,
    novas: async () => m.inbox.filter((x) => !m.ordens.some((o) => o.mensagem_id === x.id)),
    registrar: async (msg, tipo, status, pedido) => {
      const o: Ordem = {
        id: `O${m.ordens.length + 1}`, mensagem_id: msg.id, tipo, status, pedido, alvos: [], previas: [],
        previa_em: null, enviada_em: null, conversation_id: null, avisada_em: null, para_dia: null, para_hora: null,
      };
      m.ordens.push(o);
      return o;
    },
    abertas: async () => m.ordens.filter((o) => ["incompleta", "a_confirmar", "executando", "aguardando"].includes(o.status)),
    gravar: async (o, campos) => void Object.assign(o, campos),
    orcamentos: async () => m.orcamento,
    avisoDepoisDe: async () => m.avisoNoMeio,
    ler: async (texto, anterior) => {
      m.leituras.push({ texto, anterior });
      const r = m.ia.shift();
      return r ? { ...VAZIO, ...r } : null;
    },
    ravena: async () => m.ravena,
    mudarRavena: async (ligar, numero) => {
      if (m.ravenaFora) throw new Error("fora");
      const quais = m.ravena.filter((c) => (!numero || c.numero === numero) && c.iaDesligada === ligar);
      quais.forEach((c) => (c.iaDesligada = !ligar));
      return { mudou: quais.length > 0, conversas: ligar && quais.length ? m.pendentes : 0 };
    },
    agenda: async (de, ate) => {
      if (m.agendaFora) throw new Error("fora");
      return m.eventos.filter((e) => e.start.slice(0, 10) >= de && e.start.slice(0, 10) <= ate);
    },
    encaixe: async () => m.recusa,
    fechar: async (dia, de, ate) => void m.fechados.push(`${dia} ${de}-${ate}`),
    reabrir: async () => m.fechados.splice(0).length,
    cancelar: async (id) => {
      if (m.naoCancela.includes(id)) return false;
      m.eventos = m.eventos.filter((e) => e.appointmentId !== id);
      return true;
    },
    situacao: async (id) => {
      const e = m.eventos.find((x) => x.appointmentId === id);
      return e ? { inicio: e.start.slice(0, 16), cancelado: false } : { inicio: "", cancelado: true };
    },
    respondeuEm: async () => m.respondeuEm,
    idPara: (dona, chave) => `${dona}/${chave}`,
    falarComGerente: async (id, texto) => {
      if (!enviados.has(id)) m.gerente.push({ id, texto });
      enviados.add(id);
      return true;
    },
    falarComCliente: async (_o, chave, v, texto) => {
      if (m.semWhatsapp.includes(v.nome)) return { ok: false };
      if (!enviados.has(chave)) m.clientes.push({ cliente: v.nome, texto });
      enviados.add(chave);
      return { ok: true, conversation_id: "conv" };
    },
  };
  const diz = async (texto: string | null, ia?: Partial<Pedido> | null, extra: Partial<MensagemDaEquipe> = {}) => {
    m.agora = new Date(m.agora.getTime() + 60_000);
    m.inbox.push({ id: `M${++n}`, texto, citada: null, em: m.agora.toISOString(), curtida: false, transcrevendo: false, ...extra });
    if (ia !== undefined) m.ia.push(ia);
    await rodarOrdens(p);
  };
  return { m, p, diz, rodar: () => rodarOrdens(p), ultima: () => m.gerente.at(-1)!, passa: (min: number) => void (m.agora = new Date(m.agora.getTime() + min * 60_000)) };
}

describe("o que é ordem", () => {
  it.each([
    ["quais são os agendamentos de hoje?", true], ["Desmarque todas as clientes da tarde", true], ["adianta a Maria para 14h", true],
    ["pode reabrir a agenda de amanhã", true], ["quem eu atendo amanhã?", true], ["cancela a Bia", true], ["remarque a Lia", true], ["quais horários tenho hoje?", true],
    ["Mechas 1580,00 Coloração raiz 250", false], ["Sim", false], ["não precisa", false], ["bom dia", false], ["", false],
  ])("%s → %s", (t, r) => expect(pareceOrdem(t)).toBe(r));

  it("orçamento, sim solto e conversa não gastam IA nem recebem resposta", async () => {
    const { m, diz } = mundo();
    for (const t of ["Mechas 1580", "sim", "bom dia"]) await diz(t);
    expect(m.leituras).toEqual([]);
    expect(m.gerente).toEqual([]);
    expect(m.ordens.map((o) => o.tipo)).toEqual(["ignorada", "ignorada", "ignorada"]);
  });

  it("resposta em cima da pergunta de um orçamento é do orçamento", async () => {
    const { m, diz } = mundo();
    m.orcamento = { perguntas: ["P1"], aberto: true, aConfirmar: false };
    await diz("900, e depois quero agendar", undefined, { citada: "P1" });
    expect(m.leituras).toEqual([]);
    expect(m.ordens[0]!.tipo).toBe("ignorada");
  });

  it("áudio ainda sem transcrição espera", async () => {
    const { m, diz } = mundo();
    await diz(null, undefined, { transcrevendo: true });
    expect(m.ordens).toEqual([]);
  });

  it("a IA não entendeu ou não respondeu: avisa e não faz nada", async () => {
    const { m, diz, ultima } = mundo();
    await diz("cancela aquilo", { tipo: "outro" });
    expect(ultima().texto).toContain("Não entendi");
    await diz("cancela aquilo", null);
    expect(ultima().texto).toContain("Não entendi");
    expect(m.clientes).toEqual([]);
  });

  it("ordem sobre outra profissional não vira ordem sobre a Shirley", async () => {
    const { m, diz, ultima } = mundo();
    await diz("desmarca as clientes da Maju à tarde", { ...TARDE, outra_profissional: true });
    expect(ultima().texto).toContain("só mexo na agenda da Shirley");
    await diz("sim");
    expect(m.clientes).toEqual([]);
  });
});

describe("agenda", () => {
  it("lista em ordem, com serviços juntos e quem já confirmou", async () => {
    const { m, diz, ultima } = mundo();
    m.eventos.push(ev("2", "14:00", "Maria Silva", { serviceName: "Tratamento" }));
    m.eventos[2]!.systemStatus = "CONFIRMED";
    await diz("quais são os agendamentos de hoje", { tipo: "agenda", dia: HOJE });
    expect(ultima().texto).toBe(
      "*Agenda da Shirley: hoje, terça-feira, 29/12*\n\n9h · Lia Manhã · Corte de cabelo\n14h · Maria Silva · Corte de cabelo, Tratamento\n" +
        "15h30 · Bia Souza · Corte de cabelo ✅\n16h · Maria Lima · Corte de cabelo\n\n4 clientes. ✅ = já confirmou.",
    );
  });
  it("sem dia é hoje; dia vazio diz que está vazio; semana tem teto de 7 dias", async () => {
    const { m, diz, ultima } = mundo();
    await diz("minha agenda", { tipo: "agenda" });
    expect(ultima().texto).toContain("hoje");
    await diz("agenda de amanhã", { tipo: "agenda", dia: "2026-12-30" });
    expect(ultima().texto).toContain("Nenhuma cliente");
    m.eventos.push(ev("9", "10:00", "Longe Demais", { start: "2027-01-10T10:00:00" }));
    await diz("agenda do mês", { tipo: "agenda", dia: HOJE, ate_dia: "2027-01-28" });
    expect(ultima().texto).not.toContain("Longe");
  });
  it("Fresha fora do ar: diz que não leu", async () => {
    const { m, diz, ultima } = mundo();
    m.agendaFora = true;
    await diz("agenda de hoje", { tipo: "agenda", dia: HOJE });
    expect(ultima().texto).toContain("Não consegui ler a agenda");
  });
});

describe("desmarcar", () => {
  it("mostra a lista e a mensagem, e só depois do sim avisa, cancela e fecha o período", async () => {
    const { m, diz, ultima } = mundo();
    await diz("desmarque todas de hoje à tarde, a Shirley passou mal", TARDE);
    expect(ultima().texto).toContain("Vou desmarcar *3 clientes*");
    expect(ultima().texto).toContain("14h · Maria Silva\n15h30 · Bia Souza\n16h · Maria Lima");
    expect(ultima().texto).toContain("*hoje, às 14h*. A Shirley teve um imprevisto de saúde.");
    expect(ultima().texto).not.toContain("Lia");
    expect([m.clientes, m.fechados, m.eventos.length]).toEqual([[], [], 4]);

    await diz("sim");
    expect(m.fechados[0]).toBe(`${HOJE} 12:00-23:59`);
    expect(m.clientes.map((c) => c.cliente)).toEqual(["Maria Silva", "Bia Souza", "Maria Lima"]);
    expect(m.clientes[0]!.texto).toBe(
      "Oi, Maria! Aqui é a Ravena, do Atemporal Salon 🤎\n\nInfelizmente precisamos desmarcar o seu horário com a Shirley *hoje, às 14h*. " +
        "A Shirley teve um imprevisto de saúde.\n\nPedimos desculpas pelo transtorno. Qual dia e horário ficam bons para você? Já deixo remarcado 🌷",
    );
    expect(m.eventos.map((e) => e.appointmentId)).toEqual(["1"]);
    expect(ultima().texto).toContain("Avisei e desmarquei *3 clientes*");
    expect(m.ordens[0]).toMatchObject({ status: "feita", pedido: null });
  });

  it("mais de três saem em rodadas, sem repetir", async () => {
    const { m, diz, rodar } = mundo();
    m.eventos.push(ev("5", "17:00", "Eva Dias"));
    await diz("desmarque a tarde", TARDE);
    await diz("pode mandar");
    expect(m.clientes).toHaveLength(3);
    await rodar();
    await rodar();
    expect(m.clientes).toHaveLength(4);
  });

  it.each(["pode desmarcar", "Sim, pode desmarcar todas!", "ok, pode avisar elas por favor"])("%s confirma", async (sim) => {
    const { m, diz } = mundo();
    await diz("desmarque a tarde", TARDE);
    await diz(sim);
    expect(m.clientes).toHaveLength(3);
  });

  it.each(["pode desmarcar só a Bia", "sim, mas desmarque a partir das 15h"])("%s não confirma: é correção", async (texto) => {
    const { m, diz } = mundo();
    await diz("desmarque a tarde", TARDE);
    await diz(texto, { ...TARDE, de: "15:00" });
    expect(m.clientes).toEqual([]);
    expect(m.leituras).toHaveLength(2);
  });

  it("não: nada acontece, e um sim depois também não", async () => {
    const { m, diz, ultima } = mundo();
    await diz("desmarque a tarde", TARDE);
    await diz("não");
    expect(ultima().texto).toContain("não fiz nada");
    await diz("sim");
    expect(m.clientes).toEqual([]);
  });

  it("correção refaz a prévia, e o sim em cima da antiga não vale", async () => {
    const { m, diz, ultima } = mundo();
    await diz("desmarque a tarde", TARDE);
    const antiga = ultima().id;
    await diz("só a partir das 15h", { ...TARDE, de: "15:00" });
    expect(m.leituras[1]!.anterior).toMatchObject({ tipo: "desmarcar", de: "12:00" });
    expect(ultima().texto).toContain("*2 clientes*");
    await diz("sim", undefined, { citada: antiga });
    expect(ultima().texto).toContain("já mudou");
    expect(m.clientes).toEqual([]);
    await diz(null, undefined, { citada: m.ordens[0]!.previas.at(-1)!, curtida: true });
    expect(m.clientes.map((c) => c.cliente)).toEqual(["Bia Souza", "Maria Lima"]);
  });

  it("com orçamento também esperando o sim, pede para responder em cima", async () => {
    const { m, diz, ultima } = mundo();
    await diz("desmarque a tarde", TARDE);
    m.orcamento = { perguntas: ["P1"], aberto: true, aConfirmar: true };
    await diz("sim");
    expect(ultima().texto).toContain("em cima");
    expect(m.clientes).toEqual([]);
    expect(m.ordens.at(-1)!.tipo).toBe("resposta");
    await diz("sim", undefined, { citada: "P1" });
    expect(m.clientes).toEqual([]);
    await diz("sim", undefined, { citada: m.ordens[0]!.previas.at(-1)! });
    expect(m.clientes).toHaveLength(3);
  });

  it("um aviso saiu depois da prévia: o ok solto não desmarca ninguém; em cima dela, desmarca", async () => {
    const { m, diz, ultima } = mundo();
    await diz("desmarque a tarde", TARDE);
    m.avisoNoMeio = true;
    await diz("ok");
    expect(ultima().texto).toContain("em cima da mensagem");
    expect([m.clientes.length, m.ordens[0]!.status]).toEqual([0, "a_confirmar"]);
    await diz("sim", undefined, { citada: m.ordens[0]!.previas.at(-1)! });
    expect(m.clientes).toHaveLength(3);
  });

  it("valor de orçamento solto no meio não mexe na ordem", async () => {
    const { m, diz } = mundo();
    await diz("desmarque a tarde", TARDE);
    m.orcamento = { perguntas: ["P1"], aberto: true, aConfirmar: false };
    await diz("mechas 900");
    expect(m.leituras).toHaveLength(1);
    expect(m.ordens.at(-1)!.tipo).toBe("ignorada");
  });

  it("resposta solta a uma pergunta, com orçamento aberto: pergunta de qual é; abandonada, solta o orçamento", async () => {
    const { m, diz, ultima, passa } = mundo();
    await diz("desmarca a Maria", { tipo: "desmarcar", dia: HOJE, cliente: "Maria" });
    m.orcamento = { perguntas: ["P1"], aberto: true, aConfirmar: false };
    await diz("a das 16");
    expect(ultima().texto).toContain("sobre um orçamento");
    expect(m.ordens.at(-1)!.tipo).toBe("resposta");
    passa(121);
    await diz("900");
    expect(m.ordens[0]!.status).toBe("cancelada");
    expect(m.ordens.at(-1)!.tipo).toBe("ignorada");
    expect(m.leituras).toHaveLength(1);
  });

  it("sim horas depois não vale: a agenda já é outra", async () => {
    const { m, diz, ultima, passa } = mundo();
    await diz("desmarque a tarde", TARDE);
    passa(121);
    await diz("sim");
    expect(ultima().texto).toContain("faz tempo");
    expect(m.clientes).toEqual([]);
  });

  it("uma cliente só: não fecha o período, e duas Marias pedem o horário", async () => {
    const { m, diz, ultima } = mundo();
    await diz("desmarca a Maria de hoje", { tipo: "desmarcar", dia: HOJE, cliente: "maria" });
    expect(ultima().texto).toContain("mais de uma");
    await diz("sim");
    expect(m.clientes).toEqual([]);
    await diz("a das 16", { tipo: "desmarcar", dia: HOJE, cliente: "Maria", hora_da_cliente: "16:00" });
    await diz("sim");
    expect(m.clientes.map((c) => c.cliente)).toEqual(["Maria Lima"]);
    expect(m.fechados).toEqual([]);
  });

  it("sem dia, pergunta o dia; dia que passou e período vazio não viram prévia", async () => {
    const { diz, ultima } = mundo();
    await diz("desmarca todo mundo", { tipo: "desmarcar" });
    expect(ultima().texto).toContain("De qual dia");
    await diz("de ontem", { tipo: "desmarcar", dia: "2026-12-28" });
    expect(ultima().texto).toContain("já passou");
    await diz("desmarca amanhã", { tipo: "desmarcar", dia: "2026-12-30" });
    expect(ultima().texto).toContain("Não achei");
  });

  it("quem já passou da hora, já chegou ou está sem telefone fica fora, e a prévia diz", async () => {
    const { m, diz, ultima } = mundo("14:30");
    m.eventos[2]!.customerPhone = null;
    m.eventos.push(ev("5", "17:00", "Eva Dias", { systemStatus: "ARRIVED" }));
    await diz("desmarque a tarde", TARDE);
    expect(ultima().texto).toContain("*1 cliente*");
    expect(ultima().texto).toMatch(/Não mexo nestas[^]*15h30 · Bia Souza \(sem telefone\)[^]*17h · Eva Dias/);
    expect(ultima().texto).not.toContain("Maria Silva");
  });

  it("mensagem que não sai mantém o horário, e cancelamento que falha é contado", async () => {
    const { m, diz, ultima } = mundo();
    m.semWhatsapp = ["Bia Souza"];
    m.naoCancela = ["4"];
    await diz("desmarque a tarde", TARDE);
    await diz("sim");
    expect(m.eventos.map((e) => e.appointmentId)).toEqual(["1", "3", "4"]);
    expect(ultima().texto).toContain("Avisei e desmarquei *1 cliente*");
    expect(ultima().texto).toMatch(/15h30 · Bia Souza: a mensagem não saiu/);
    expect(ultima().texto).toMatch(/16h · Maria Lima: avisei, mas/);
  });

  it("quem remarcou ou entrou depois da prévia não é tocada", async () => {
    const { m, diz, ultima } = mundo();
    await diz("desmarque a tarde", TARDE);
    m.eventos[1]!.start = `${HOJE}T11:00:00`;
    m.eventos.push(ev("8", "17:30", "Nova Cliente"));
    await diz("sim");
    expect(m.clientes.map((c) => c.cliente)).toEqual(["Bia Souza", "Maria Lima"]);
    expect(ultima().texto).toContain("mudou de horário");
    expect(ultima().texto).toContain("17h30 · Nova Cliente");
  });

  it("de noite espera as 8h", async () => {
    const { m, diz, ultima, passa, rodar } = mundo("21:30");
    const amanha = "2026-12-30";
    m.eventos = [ev("1", "14:00", "Maria Silva", { start: `${amanha}T14:00:00` })];
    await diz("desmarca amanhã", { tipo: "desmarcar", dia: amanha });
    await diz("sim");
    expect(ultima().texto).toContain("às 8h");
    expect(m.clientes).toEqual([]);
    passa(11 * 60);
    await rodar();
    expect(m.clientes[0]!.texto).toContain("*hoje, às 14h*");
  });

  it("caiu entre avisar e cancelar: a rodada seguinte termina sem avisar de novo", async () => {
    const { m, p, diz, rodar } = mundo();
    await diz("desmarca a Bia", { tipo: "desmarcar", dia: HOJE, cliente: "Bia" });
    const cancelar = p.cancelar;
    p.cancelar = async () => Promise.reject(new Error("caiu"));
    await diz("sim").catch(() => {});
    p.cancelar = cancelar;
    await rodar();
    expect(m.clientes).toHaveLength(1);
    expect(m.eventos.some((e) => e.appointmentId === "3")).toBe(false);
    expect(m.ordens[0]!.status).toBe("feita");
  });
});

describe("adiantar", () => {
  const BIA: Partial<Pedido> = { tipo: "adiantar", dia: HOJE, cliente: "Bia", nova_hora: "13:00", explicacao: "Abriu um horário mais cedo." };

  it("pergunta à cliente só depois do sim e conta quando ela aceita", async () => {
    const { m, diz, ultima, rodar } = mundo();
    await diz("adiante a Bia para 13h", BIA);
    expect(m.clientes).toEqual([]);
    expect(ultima().texto).toContain("Bia Souza");
    await diz("sim");
    expect(m.clientes[0]!.texto).toBe(
      "Oi, Bia! Aqui é a Ravena, do Atemporal Salon 🤎\n\nO seu horário com a Shirley está marcado para *hoje, às 15h30*. Abriu um horário mais cedo.\n\n" +
        "Você conseguiria vir *hoje, às 13h*? Se puder, me responde aqui que eu já mudo. Se não der, fica tudo como está 🌷",
    );
    expect(m.ordens[0]).toMatchObject({ status: "aguardando", para_dia: HOJE, para_hora: "13:00", conversation_id: "conv" });
    expect(m.eventos[2]!.start).toContain("15:30");
    m.eventos[2]!.start = `${HOJE}T13:00:00`;
    await rodar();
    expect(ultima().texto).toContain("aceitou");
    expect(m.ordens[0]!.status).toBe("feita");
  });

  it("sem hora pergunta; hora ocupada diz o motivo e pede outra", async () => {
    const { m, diz, ultima } = mundo();
    await diz("adiante a Bia", { ...BIA, nova_hora: null });
    expect(ultima().texto).toContain("Para que horas");
    m.recusa = "Horário ocupado.";
    await diz("14h", BIA);
    expect(ultima().texto).toContain("Horário ocupado");
    await diz("sim");
    expect(m.clientes).toEqual([]);
  });

  it("respondeu e não mudou, ou ficou em silêncio: a gerente fica sabendo uma vez", async () => {
    const { m, diz, ultima, passa, rodar } = mundo();
    await diz("adiante a Bia", BIA);
    await diz("sim");
    m.respondeuEm = m.agora.toISOString();
    await rodar();
    expect(ultima().texto).toContain("Perguntei");
    passa(16);
    await rodar();
    expect(ultima().texto).toContain("respondeu");
    const quantas = m.gerente.length;
    passa(5);
    await rodar();
    expect(m.gerente).toHaveLength(quantas);
    // Mudou de ideia depois: a gerente também precisa saber.
    m.eventos[2]!.start = `${HOJE}T13:00:00`;
    await rodar();
    expect(ultima().texto).toContain("aceitou");
  });

  it("a hora nova chega sem resposta: encerra e o horário continua", async () => {
    const { m, diz, ultima, passa, rodar } = mundo();
    await diz("adiante a Bia", BIA);
    await diz("sim");
    passa(61);
    await rodar();
    expect(ultima().texto).toContain("ainda não respondeu");
    passa(130);
    await rodar();
    expect(m.ordens[0]!.status).toBe("feita");
  });
});

describe("reabrir e trocar de assunto", () => {
  it("reabre o que foi fechado", async () => {
    const { m, diz, ultima } = mundo();
    m.fechados = ["x"];
    await diz("pode reabrir a agenda de hoje", { tipo: "reabrir", dia: HOJE });
    expect(ultima().texto).toContain("Reabri");
    await diz("reabre a agenda de hoje", { tipo: "reabrir", dia: HOJE });
    expect(ultima().texto).toContain("não estava fechada");
  });

  it("olhar a agenda no meio não perde a prévia; outra ordem a substitui", async () => {
    const { m, diz, ultima } = mundo();
    await diz("desmarque a tarde", TARDE);
    await diz("me mostra a agenda de hoje", { tipo: "agenda", dia: HOJE });
    expect(m.ordens[0]!.status).toBe("a_confirmar");
    await diz("melhor, adianta a Bia para 13h", { tipo: "adiantar", dia: HOJE, cliente: "Bia", nova_hora: "13:00" });
    expect(m.ordens[0]!.status).toBe("cancelada");
    await diz("sim");
    expect(m.clientes).toHaveLength(1);
    expect(ultima().texto).toContain("Perguntei");
  });

  it("sem WhatsApp nada é lido", async () => {
    const { m, diz } = mundo();
    m.canal = false;
    await diz("agenda de hoje");
    expect(m.ordens).toEqual([]);
  });
});

describe("ligar e desligar a Ravena", () => {
  it("desliga na hora, sem IA e sem 'sim', e continua atendendo a gerência", async () => {
    const { m, diz, ultima } = mundo();
    await diz("Desativa a Ravena");
    expect(m.ravena.every((c) => c.iaDesligada)).toBe(true);
    expect(m.leituras).toEqual([]);
    expect(ultima().texto).toContain("parei de atender");
    await diz("quais são os agendamentos de hoje?", { tipo: "agenda", dia: HOJE });
    expect(ultima().texto).toContain("Maria Silva");
  });

  it("um número só, e a resposta diz como ficou cada um", async () => {
    const { m, diz, ultima } = mundo();
    await diz("desliga a Ravena da Shirley");
    expect(m.ravena.map((c) => c.iaDesligada)).toEqual([true, false]);
    expect(ultima().texto).toContain("atendendo as clientes no *WhatsApp do salão*");
    expect(ultima().texto).toContain("desligada no *WhatsApp da Shirley*");
  });

  it("religar diz quantas conversas vai conferir; repetir não muda nada", async () => {
    const { m, diz, ultima } = mundo();
    m.pendentes = 3;
    await diz("desliga a Ravena");
    await diz("liga a Ravena");
    expect(m.ravena.some((c) => c.iaDesligada)).toBe(false);
    expect(ultima().texto).toContain("as 3 conversas");
    await diz("liga a Ravena");
    expect(ultima().texto).toContain("Já estava assim");
  });

  it("na dúvida, atrasada ou com falha: não promete nada", async () => {
    const { m, diz, ultima } = mundo();
    await diz("não desliga a Ravena");
    expect(ultima().texto).toContain("Estou atendendo");
    await diz("desliga a Ravena", undefined, { em: new Date(m.agora.getTime() - 40 * 60_000).toISOString() });
    expect(ultima().texto).toContain("não mudei nada");
    expect(m.ravena.some((c) => c.iaDesligada)).toBe(false);
    m.ravenaFora = true;
    await diz("desliga a Ravena");
    expect(ultima().texto).toContain("Não consegui confirmar");
  });

  it("não derruba o pedido aberto, e a prévia avisa que quem responde a cliente é a equipe", async () => {
    const { m, diz, ultima } = mundo();
    await diz("desliga a Ravena");
    await diz("desmarque as clientes de hoje à tarde", TARDE);
    expect(ultima().texto).toContain("é a equipe");
    await diz("liga a Ravena");
    await diz("sim");
    expect(m.clientes).toHaveLength(3);
  });
});
