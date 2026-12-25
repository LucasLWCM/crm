import { beforeEach, describe, expect, it } from "vitest";

import {
  curtidaPositiva,
  rodarConfirmacoes,
  type AgendamentoDaLinha,
  type LinhaDaAgenda,
  type Pendencia,
  type Portas,
  type Sinais,
  type TipoDeEnvio,
} from "./confirmacao-de-horario";

/** Hora do salão (UTC-4) → instante. */
const local = (texto: string) => new Date(`${texto}:00-04:00`);
const DIA = "2026-12-29"; // terça; o lembrete sai no domingo 27 e o aviso na segunda 28
const SILENCIO: Sinais = { respondeuEm: null, equipeFalou: false, semIdentificar: false, avisoEntregue: true, canalEstavel: true };

let relogio: Date;
let agenda: LinhaDaAgenda[];
let linhas: Pendencia[];
let sinais: Record<string, Partial<Sinais>>;
let envios: { cliente: string; tipo: TipoDeEnvio; texto: string; em: Date }[];
let cancelados: string[];
let avisos: string[];
let falhaNoEnvio: string | null;
let canal: boolean;
/** O que a consulta individual diz quando a lista da Fresha ainda está atrasada. */
let jaMudou: Record<string, string>;
let curtiram: string[];
let freshaRecusa: boolean;
let naVespera: string | null;

const ag = (id: string, hora = "10:00", status = "UNCONFIRMED", nome = "Ana", cliente_id = id): AgendamentoDaLinha => ({
  agendamento_id: id, cliente_id, nome, hora, status,
});
const cliente = (n: number, ...ags: AgendamentoDaLinha[]): LinhaDaAgenda => ({
  cliente: `55679000000${n}`, telefone: `+55679000000${n}`, agendamentos: ags.length ? ags : [ag(`a${n}`)],
});

function portas(numero: Portas["numero"] = "shirley"): Portas {
  return {
    numero,
    diaNaVespera: naVespera,
    agora: () => new Date(relogio),
    esperar: async (ms) => void (relogio = new Date(relogio.getTime() + ms)),
    canalPronto: async () => canal,
    agendaDoDia: async (dia) => (dia === DIA ? structuredClone(agenda) : []),
    statusAgora: async (id) => jaMudou[id] ?? agenda.flatMap((l) => l.agendamentos).find((a) => a.agendamento_id === id)?.status ?? "CANCELLED",
    diaPlanejado: async (dia) => linhas.some((l) => l.dia === dia),
    abertas: async () => structuredClone(linhas.filter((l) => ["a_lembrar", "lembrada", "avisada", "cancelando"].includes(l.status))),
    criar: async (novas) => {
      for (const n of novas) {
        if (linhas.some((l) => l.dia === n.dia && l.cliente === n.cliente)) continue;
        linhas.push({ id: `l${linhas.length + 1}`, lembrete_em: null, aviso_em: null, prazo_em: null, ultimo_envio_em: null, mudou_em: relogio.toISOString(), ...n });
      }
    },
    ultimoEnvio: async () => {
      const u = linhas.filter((l) => l.ultimo_envio_em).sort((a, b) => b.ultimo_envio_em!.localeCompare(a.ultimo_envio_em!))[0];
      return u ? { id: u.id, em: new Date(u.ultimo_envio_em!) } : null;
    },
    mudar: async (l, campos) => {
      const alvo = linhas.find((x) => x.id === l.id && x.status === l.status);
      if (!alvo) return false;
      Object.assign(alvo, campos, { mudou_em: relogio.toISOString() });
      return true;
    },
    sinais: async (l) => ({ ...SILENCIO, ...sinais[l.cliente] }),
    enviar: async (l, _a, tipo, texto) => {
      if (falhaNoEnvio) return { ok: false, motivo: falhaNoEnvio };
      envios.push({ cliente: l.cliente, tipo, texto, em: new Date(relogio) });
      return { ok: true };
    },
    curtidas: async (ls) => ls.filter((l) => curtiram.includes(l.cliente)).map((l) => l.id),
    confirmar: async (id) => {
      if (freshaRecusa) return false;
      agenda.flatMap((l) => l.agendamentos).find((a) => a.agendamento_id === id)!.status = "CONFIRMED";
      return true;
    },
    cancelar: async (id) => {
      cancelados.push(id);
      return true;
    },
    avisarEquipe: async (_l, titulo) => void avisos.push(titulo),
  };
}

/** Roda minuto a minuto, como o relógio do servidor. */
async function de(inicio: string, ate: string) {
  const fim = local(ate).getTime();
  for (let t = local(inicio).getTime(); t <= fim; t += 60_000) {
    relogio = new Date(Math.max(t, relogio.getTime()));
    await rodarConfirmacoes(portas());
  }
}
const confirmar = (n: number) => agenda[n]!.agendamentos.forEach((a) => (a.status = "CONFIRMED"));
const de_tipo = (tipo: TipoDeEnvio) => envios.filter((e) => e.tipo === tipo);

beforeEach(() => {
  relogio = local("2026-12-27T12:00");
  agenda = [cliente(1)];
  linhas = []; envios = []; cancelados = []; avisos = []; sinais = {};
  falhaNoEnvio = null;
  canal = true;
  jaMudou = {};
  curtiram = [];
  freshaRecusa = false;
  naVespera = null;
});

describe("lembrete, dois dias antes", () => {
  it("sai entre 17h e 18h, uma vez, com o horário e a regra do cancelamento", async () => {
    await de("2026-12-27T16:00", "2026-12-27T16:59");
    expect(envios).toHaveLength(0);
    await de("2026-12-27T17:00", "2026-12-27T19:30");
    expect(envios).toHaveLength(1);
    expect(envios[0]!.em.getTime()).toBeLessThan(local("2026-12-27T18:00").getTime());
    expect(envios[0]!.texto).toMatch(/Ana/);
    expect(envios[0]!.texto).toMatch(/terça-feira, dia 29\/12, às 10h/);
    expect(envios[0]!.texto).toMatch(/cancelado/);
    expect(envios[0]!.texto).toMatch(/imprevisto/);
  });

  it("vinte clientes: intervalos de 30 s a 2 min e variados", async () => {
    agenda = Array.from({ length: 20 }, (_, i) => ({ ...cliente(1), cliente: `c${i}`, agendamentos: [ag(`a${i}`)] }));
    await de("2026-12-27T17:00", "2026-12-27T18:30");
    expect(envios).toHaveLength(20);
    const vaos = envios.slice(1).map((e, i) => (e.em.getTime() - envios[i]!.em.getTime()) / 1000);
    expect(Math.min(...vaos)).toBeGreaterThanOrEqual(30);
    expect(Math.max(...vaos)).toBeLessThanOrEqual(120);
    expect(new Set(vaos).size).toBeGreaterThan(8);
    expect(new Set(envios.map((e) => e.texto.split("\n")[0])).size).toBeGreaterThan(1);
  });

  it("quem já está confirmada na agenda não recebe nada", async () => {
    confirmar(0);
    await de("2026-12-27T17:00", "2026-12-28T21:00");
    expect(envios).toHaveLength(0);
    expect(cancelados).toHaveLength(0);
  });

  it("confirmou ou desmarcou enquanto esperava a vez: não recebe", async () => {
    agenda = [cliente(1), cliente(2), cliente(3)];
    await rodarAte("2026-12-27T17:00", () => envios.length === 1);
    const resto = agenda.filter((l) => l.cliente !== envios[0]!.cliente);
    resto[0]!.agendamentos[0]!.status = "CONFIRMED";
    agenda = agenda.filter((l) => l !== resto[1]);
    await de("2026-12-27T17:10", "2026-12-27T19:00");
    expect(envios).toHaveLength(1);
  });

  it("mãe e filha no mesmo telefone: uma mensagem com os dois horários", async () => {
    agenda = [cliente(1, ag("a1", "10:00", "UNCONFIRMED", "Ana"), ag("a2", "10:30", "UNCONFIRMED", "Bia"))];
    await de("2026-12-27T17:00", "2026-12-27T18:00");
    expect(envios).toHaveLength(1);
    expect(envios[0]!.texto).toMatch(/10h \(Ana\) e 10h30 \(Bia\)/);
  });

  it("corte e tratamento da mesma pessoa contam como um horário só", async () => {
    agenda = [cliente(1, ag("a1", "10:00", "UNCONFIRMED", "Ana", "c1"), ag("a2", "10:30", "UNCONFIRMED", "Ana", "c1"))];
    await de("2026-12-27T17:00", "2026-12-27T18:00");
    expect(envios[0]!.texto).toMatch(/às 10h[^3]/);
    expect(envios[0]!.texto).not.toMatch(/10h30/);
  });

  it("sem telefone ou sem WhatsApp vai para a equipe", async () => {
    agenda = [{ ...cliente(1), cliente: "sem_telefone:9", telefone: null }];
    await de("2026-12-27T17:00", "2026-12-28T21:00");
    expect(envios).toHaveLength(0);
    expect(avisos).toHaveLength(1);
    expect(cancelados).toHaveLength(0);
  });
});

async function rodarAte(inicio: string, pronto: () => boolean) {
  for (let t = local(inicio).getTime(); !pronto(); t += 60_000) {
    relogio = new Date(Math.max(t, relogio.getTime()));
    await rodarConfirmacoes(portas());
  }
}

describe("aviso na véspera, a partir das 8h", () => {
  beforeEach(() => de("2026-12-27T17:00", "2026-12-27T19:00"));

  it("vai só para quem não respondeu nem confirmou", async () => {
    await de("2026-12-28T07:00", "2026-12-28T07:59");
    expect(de_tipo("aviso")).toHaveLength(0);
    await de("2026-12-28T08:00", "2026-12-28T09:00");
    expect(de_tipo("aviso")).toHaveLength(1);
    expect(de_tipo("aviso")[0]!.texto).toMatch(/até o meio-dia de hoje/);
  });

  it("confirmou: nenhuma outra mensagem e nenhum cancelamento", async () => {
    confirmar(0);
    await de("2026-12-28T08:00", "2026-12-28T21:30");
    expect(envios).toHaveLength(1);
    expect(cancelados).toHaveLength(0);
    expect(avisos).toHaveLength(0);
  });

  it("respondeu sem confirmar: a equipe decide, sem aviso nem cancelamento", async () => {
    sinais[agenda[0]!.cliente] = { respondeuEm: local("2026-12-27T18:00") };
    await de("2026-12-28T08:00", "2026-12-28T21:30");
    expect(envios).toHaveLength(1);
    expect(cancelados).toHaveLength(0);
    expect(avisos).toHaveLength(1);
  });

  it("respondeu agora mesmo: espera a Ravena registrar antes de decidir", async () => {
    sinais[agenda[0]!.cliente] = { respondeuEm: local("2026-12-28T07:59") };
    await de("2026-12-28T08:00", "2026-12-28T08:05");
    expect(avisos).toHaveLength(0);
    confirmar(0);
    await de("2026-12-28T08:06", "2026-12-28T21:00");
    expect(avisos).toHaveLength(0);
    expect(envios).toHaveLength(1);
  });

  it("depois das 10h não avisa mais: sobraria pouco tempo até o meio-dia", async () => {
    await de("2026-12-28T10:00", "2026-12-28T21:00");
    expect(envios).toHaveLength(1);
    expect(cancelados).toHaveLength(0);
    expect(avisos).toHaveLength(1);
  });

  it("a equipe já falou com ela: não atropela", async () => {
    sinais[agenda[0]!.cliente] = { equipeFalou: true };
    await de("2026-12-28T08:00", "2026-12-28T21:00");
    expect(envios).toHaveLength(1);
    expect(cancelados).toHaveLength(0);
  });
});

describe("cancelamento, ao meio-dia da véspera", () => {
  beforeEach(async () => {
    await de("2026-12-27T17:00", "2026-12-27T19:00");
    await de("2026-12-28T08:00", "2026-12-28T09:00");
  });

  it("só a partir do meio-dia; avisa a cliente e a equipe", async () => {
    await de("2026-12-28T09:01", "2026-12-28T11:59");
    expect(cancelados).toHaveLength(0);
    await de("2026-12-28T12:00", "2026-12-28T12:10");
    expect(cancelados).toEqual(["a1"]);
    expect(de_tipo("cancelamento")).toHaveLength(1);
    expect(de_tipo("cancelamento")[0]!.texto).toMatch(/foi cancelado[^]*reagendar para outro momento/);
    expect(de_tipo("cancelamento")[0]!.em.getTime()).toBeGreaterThanOrEqual(local("2026-12-28T12:00").getTime());
    expect(avisos).toHaveLength(1);
  });

  it("confirmou no último minuto: não cancela", async () => {
    await de("2026-12-28T09:01", "2026-12-28T11:58");
    confirmar(0);
    await de("2026-12-28T11:59", "2026-12-28T21:30");
    expect(cancelados).toHaveLength(0);
    expect(envios).toHaveLength(2);
  });

  it.each<[string, Partial<Sinais>]>([
    ["respondeu qualquer coisa", { respondeuEm: local("2026-12-28T10:00") }],
    ["a equipe assumiu", { equipeFalou: true }],
    ["há mensagem de número sem identificação", { semIdentificar: true }],
    ["o aviso não chegou ao celular", { avisoEntregue: false }],
    ["o WhatsApp caiu no meio", { canalEstavel: false }],
  ])("%s: não cancela e chama a equipe", async (_n, s) => {
    sinais[agenda[0]!.cliente] = s;
    await de("2026-12-28T11:50", "2026-12-28T13:30");
    expect(cancelados).toHaveLength(0);
    expect(avisos).toHaveLength(1);
  });

  it("servidor parado até tarde: não cancela de madrugada nem no dia", async () => {
    await de("2026-12-28T22:30", "2026-12-28T22:40");
    await de("2026-12-29T08:00", "2026-12-29T08:10");
    expect(cancelados).toHaveLength(0);
    expect(avisos).toHaveLength(1);
  });

  it("de duas no mesmo telefone, cancela só a que não confirmou", async () => {
    agenda = [cliente(1, ag("a1", "10:00", "CONFIRMED", "Ana"), ag("a2", "10:30", "UNCONFIRMED", "Bia"))];
    await de("2026-12-28T12:00", "2026-12-28T12:30");
    expect(cancelados).toEqual(["a2"]);
  });
});

describe("curtida no lembrete", () => {
  beforeEach(() => de("2026-12-27T17:00", "2026-12-27T19:00"));

  it("confirma na agenda, diz que está tudo certo uma vez e encerra", async () => {
    curtiram = [agenda[0]!.cliente];
    await de("2026-12-27T21:00", "2026-12-27T21:03");
    expect(agenda[0]!.agendamentos[0]!.status).toBe("CONFIRMED");
    expect(de_tipo("confirmacao")).toHaveLength(1);
    expect(de_tipo("confirmacao")[0]!.texto).toMatch(/tudo certo com o seu agendamento/);
    expect(de_tipo("confirmacao")[0]!.texto).toMatch(/terça-feira, dia 29\/12, às 10h/);
    await de("2026-12-28T08:00", "2026-12-28T21:30");
    expect(envios).toHaveLength(2);
    expect(cancelados).toHaveLength(0);
    expect(avisos).toHaveLength(0);
  });

  it("curtiu o aviso da véspera: não cancela", async () => {
    await de("2026-12-28T08:00", "2026-12-28T09:00");
    curtiram = [agenda[0]!.cliente];
    await de("2026-12-28T11:50", "2026-12-28T21:30");
    expect(cancelados).toHaveLength(0);
    expect(de_tipo("confirmacao")).toHaveLength(1);
  });

  it("duas rodadas ao mesmo tempo respondem uma vez só", async () => {
    curtiram = [agenda[0]!.cliente];
    await Promise.all([rodarConfirmacoes(portas()), rodarConfirmacoes(portas())]);
    expect(de_tipo("confirmacao")).toHaveLength(1);
  });

  it("a Fresha recusou: não diz que está certo, não cancela e chama a equipe", async () => {
    curtiram = [agenda[0]!.cliente];
    sinais[agenda[0]!.cliente] = { respondeuEm: local("2026-12-27T20:59") };
    freshaRecusa = true;
    await de("2026-12-27T21:00", "2026-12-27T21:03");
    await de("2026-12-28T08:00", "2026-12-28T21:30");
    expect(envios).toHaveLength(1);
    expect(cancelados).toHaveLength(0);
    expect(avisos).toHaveLength(1);
  });

  it("vale joinha e coração de qualquer cor; carinha triste e joinha para baixo não", () => {
    for (const e of ["👍", "👍🏽", "❤️", "❤", "🤎", "🙏🏻", "👌", "✅", "🥰", "😍"]) expect(curtidaPositiva(e), e).toBe(true);
    for (const e of ["👎", "😢", "😮", "😂", "", null, "sim"]) expect(curtidaPositiva(e), String(e)).toBe(false);
  });
});

describe("a lista da Fresha atrasa alguns segundos", () => {
  it.each(["CONFIRMED", "CANCELLED"])("lista velha, mas o agendamento já está %s: não manda nada", async (status) => {
    jaMudou = { a1: status };
    await de("2026-12-27T17:00", "2026-12-27T18:30");
    expect(envios).toHaveLength(0);
    expect(linhas[0]!.status).toBe(status === "CONFIRMED" ? "confirmada" : "sem_efeito");
  });

  it("confirmou segundos antes do aviso e do cancelamento: nem um nem outro", async () => {
    await de("2026-12-27T17:00", "2026-12-27T18:30");
    jaMudou = { a1: "CONFIRMED" };
    await de("2026-12-28T08:00", "2026-12-28T21:00");
    expect(envios).toHaveLength(1);
    expect(cancelados).toHaveLength(0);
  });
});

describe("falhas", () => {
  it("WhatsApp fora do ar: não marca como enviado e tenta de novo", async () => {
    canal = false;
    await de("2026-12-27T17:00", "2026-12-27T17:20");
    expect(linhas[0]?.status).toBe("a_lembrar");
    canal = true;
    await de("2026-12-27T17:21", "2026-12-27T18:00");
    expect(envios).toHaveLength(1);
  });

  it("envio recusado vai para a equipe e nunca vira cancelamento", async () => {
    falhaNoEnvio = "numero_sem_whatsapp";
    await de("2026-12-27T17:00", "2026-12-28T21:30");
    expect(avisos).toHaveLength(1);
    expect(cancelados).toHaveLength(0);
  });

  it("ninguém recebeu o lembrete a tempo: não recebe aviso de cancelamento", async () => {
    canal = false;
    await de("2026-12-27T17:00", "2026-12-27T20:10");
    canal = true;
    await de("2026-12-28T08:00", "2026-12-28T21:00");
    expect(envios).toHaveLength(0);
    expect(avisos).toHaveLength(1);
  });

  it("duas rodadas ao mesmo tempo mandam uma mensagem só", async () => {
    relogio = local("2026-12-27T17:10");
    await Promise.all([rodarConfirmacoes(portas()), rodarConfirmacoes(portas())]);
    expect(envios).toHaveLength(1);
  });
});

describe("exceção: lembrete só na véspera, cancelamento às 8h do dia", () => {
  beforeEach(() => (naVespera = DIA));

  it("sai um lembrete só, a qualquer hora da véspera, com o prazo das 8h", async () => {
    await de("2026-12-28T11:00", "2026-12-28T21:00");
    expect(envios).toHaveLength(1);
    expect(envios[0]!.texto).toMatch(/horário de amanhã com a Shirley: \*terça-feira, dia 29\/12, às 10h\*/);
    expect(envios[0]!.texto).toMatch(/até amanhã, às 8h, o seu horário será cancelado e a vaga passará para a lista de espera/);
    expect(cancelados).toHaveLength(0);
  });

  it("quem ficou em silêncio só é cancelada a partir das 8h do dia, e a mensagem fala em hoje", async () => {
    await de("2026-12-28T11:00", "2026-12-29T07:59");
    expect(cancelados).toHaveLength(0);
    await de("2026-12-29T08:00", "2026-12-29T09:30");
    expect(cancelados).toEqual(["a1"]);
    expect(de_tipo("cancelamento")[0]!.texto).toMatch(/horário de hoje/);
  });

  it("quem confirmou não recebe mais nada", async () => {
    await de("2026-12-28T11:00", "2026-12-28T12:00");
    confirmar(0);
    await de("2026-12-28T12:01", "2026-12-29T10:00");
    expect(envios).toHaveLength(1);
    expect(cancelados).toHaveLength(0);
    expect(linhas[0]!.status).toBe("confirmada");
  });

  it("respondeu sem confirmar: vai para a equipe, sem cancelar", async () => {
    await de("2026-12-28T11:00", "2026-12-28T12:00");
    sinais[agenda[0]!.cliente] = { respondeuEm: local("2026-12-28T12:30") };
    await de("2026-12-29T07:50", "2026-12-29T09:30");
    expect(cancelados).toHaveLength(0);
    expect(avisos).toHaveLength(1);
  });

  it("servidor parado até as 9h: ninguém é cancelada na hora de vir", async () => {
    await de("2026-12-28T11:00", "2026-12-28T12:00");
    await de("2026-12-29T09:00", "2026-12-29T10:00");
    expect(cancelados).toHaveLength(0);
    expect(avisos).toHaveLength(1);
  });

  it("quinze clientes: de 1 a 4 min entre uma e outra, e todos os cancelamentos antes das 9h", async () => {
    agenda = Array.from({ length: 15 }, (_, i) => ({ ...cliente(1), cliente: `c${i}`, agendamentos: [ag(`a${i}`)] }));
    await de("2026-12-28T11:00", "2026-12-28T13:00");
    expect(envios).toHaveLength(15);
    const vaos = envios.slice(1).map((e, i) => (e.em.getTime() - envios[i]!.em.getTime()) / 1000);
    expect(Math.min(...vaos)).toBeGreaterThanOrEqual(60);
    expect(Math.max(...vaos)).toBeLessThanOrEqual(240);
    await de("2026-12-29T08:00", "2026-12-29T09:30");
    expect(cancelados).toHaveLength(15);
  });
});

describe("dois WhatsApps", () => {
  const doSalao = (n: number, ...ags: AgendamentoDaLinha[]): LinhaDaAgenda => ({ ...cliente(n, ...ags), numero: "salao" });
  const com = (a: AgendamentoDaLinha, profissional: string) => ({ ...a, profissional });

  it("cada número lembra só as suas", async () => {
    agenda = [cliente(1), doSalao(2, com(ag("a2"), "Maju"))];
    relogio = local("2026-12-27T17:10");
    await rodarConfirmacoes(portas("salao"));
    expect(envios.map((e) => e.cliente)).toEqual([agenda[1]!.cliente]);
    expect(envios[0]!.texto).toMatch(/seu horário no Atemporal Salon/);
    expect(envios[0]!.texto).not.toMatch(/Shirley|Maju/);
  });

  it("Shirley e Maju no mesmo dia: uma mensagem só, com os dois horários", async () => {
    agenda = [{ ...cliente(1, com(ag("a1", "10:00", "UNCONFIRMED", "Ana", "c"), "Shirley"), com(ag("a2", "14:00", "UNCONFIRMED", "Ana", "c"), "Maju")), numero: "shirley" }];
    await de("2026-12-27T17:00", "2026-12-27T18:30");
    expect(envios).toHaveLength(1);
    expect(envios[0]!.texto).toMatch(/no Atemporal Salon: .*às 10h e 14h/);
  });
});
