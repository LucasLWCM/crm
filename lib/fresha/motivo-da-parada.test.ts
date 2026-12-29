import { describe, expect, it } from "vitest";

import { destinoDoMotivo, diaDeChamar, proximoPasso, type Leitura } from "./motivo-da-parada";

const AGORA = new Date("2026-12-29T18:00:00Z");
const ha = (horas: number) => new Date(AGORA.getTime() - horas * 3_600_000).toISOString();
const lida = (campos: Partial<Leitura> = {}): Leitura => ({
  mensagem: "m1",
  motivo: "preco",
  data: null,
  aplicada: true,
  ...campos,
});
const passo = (horas: number, leitura: Leitura | null, extra: { reagiu?: boolean; conversando?: boolean } = {}) =>
  proximoPasso({
    ultima: { id: "m1", em: ha(horas) },
    leitura,
    reagiu: extra.reagiu ?? false,
    conversando: extra.conversando ?? true,
    agora: AGORA,
  });

describe("quando ler a conversa parada", () => {
  it("espera 2 horas de silêncio e lê uma vez por mensagem", () => {
    expect(passo(1, null)).toBe("nada");
    expect(passo(3, null)).toBe("ler");
    expect(passo(3, lida())).toBe("nada");
    expect(passo(3, lida({ mensagem: "m0" }))).toBe("ler");
  });

  it("quem parou de responder só muda de coluna depois de um dia, sem nova leitura", () => {
    const parou = lida({ motivo: "parou", aplicada: false });
    expect(passo(3, parou)).toBe("nada");
    expect(passo(25, parou)).toBe("aplicar");
  });

  it("curtida não é conversa nova: volta para a mesma coluna sem nova leitura", () => {
    expect(passo(30, lida(), { reagiu: true })).toBe("aplicar");
    expect(passo(30, lida(), { reagiu: true, conversando: false })).toBe("nada");
  });

  it("cartão que a equipe trouxe de volta para Conversando fica onde está", () => {
    expect(passo(30, lida({ motivo: "parou" }))).toBe("nada");
  });
});

describe("coluna de cada motivo", () => {
  it.each([
    ["parou", "parou-de-responder"],
    ["preco", "so-perguntou-preco"],
    ["depois", "agendar-depois"],
    ["sem_horario", "sem-horario"],
    ["remarcar", "remarcar"],
    ["desistiu", "nao-vai-agendar"],
    ["ja_atendida", "nao-vai-agendar"],
    ["nao_cliente", "nao-vai-agendar"],
  ] as const)("%s vai para %s", (motivo, slug) => {
    expect(destinoDoMotivo(motivo, true)).toBe(slug);
  });

  it("quem espera resposta nossa continua em Conversando", () => {
    expect(destinoDoMotivo("esperando_nos", true)).toBeNull();
  });

  it("quem cancelou só sai de Remarcar se disse quando volta, se faltou vaga ou se desistiu", () => {
    expect(destinoDoMotivo("depois", false)).toBe("agendar-depois");
    expect(destinoDoMotivo("sem_horario", false)).toBe("sem-horario");
    expect(destinoDoMotivo("desistiu", false)).toBe("nao-vai-agendar");
    for (const m of ["parou", "preco", "ja_atendida", "nao_cliente"] as const) {
      expect(destinoDoMotivo(m, false)).toBeNull();
    }
  });
});

describe("dia de chamar de volta", () => {
  const HOJE = "2026-12-29";
  it("usa a data que ela falou", () => expect(diaDeChamar("2027-01-05", HOJE)).toBe("2027-01-05"));
  it("domingo e segunda passam para terça", () => {
    expect(diaDeChamar("2027-01-03", HOJE)).toBe("2027-01-05");
    expect(diaDeChamar("2027-01-04", HOJE)).toBe("2027-01-05");
  });
  it.each([null, "semana que vem", "2026-02-31", "2026-12-01", "2029-01-01"])(
    "sem data que sirva (%s) chama em 15 dias",
    (data) => expect(diaDeChamar(data, HOJE)).toBe("2027-01-13"),
  );
});
