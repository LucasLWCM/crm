import { describe, expect, it } from "vitest";

import type { Visita } from "@/lib/fresha/funil-pela-agenda";

import { diasDoPeriodo, janelasDeConsulta, periodoComparado, periodoDoAtalho, resumoDaAgenda, variacao } from "./painel-do-salao";

const v = (id: string, status: string, preco = 10000): Visita => ({
  agendamento_id: id, cliente: "x", inicio: "2026-12-01T09:00", status, servico: "Corte", preco_centavos: preco,
});

describe("resumo da agenda", () => {
  it("conta agendamento, e não serviço, e soma só o que foi atendido", () => {
    const r = resumoDaAgenda([
      v("1", "COMPLETED", 22000), v("1", "COMPLETED", 24000), v("2", "NO_SHOW"), v("3", "UNCONFIRMED"), v("4", "COMPLETED", 4000),
    ]);
    expect(r).toEqual({
      agendamentos: 4, atendimentos: 2, faltas: 1, valor_centavos: 50000, ticket_medio_centavos: 25000, taxa_de_faltas: 1 / 3,
    });
  });

  it("cancelado não é agendamento", () => {
    expect(resumoDaAgenda([v("1", "CANCELLED")]).agendamentos).toBe(0);
  });

  it("período vazio não inventa ticket nem taxa", () => {
    expect(resumoDaAgenda([])).toMatchObject({ ticket_medio_centavos: null, taxa_de_faltas: null });
  });
});

describe("período comparado", () => {
  it("mesmos dias do mês anterior", () => {
    expect(periodoComparado("2026-12-01", "2026-12-26", "mes_anterior")).toEqual({ de: "2026-11-01", ate: "2026-11-26" });
  });

  it("mês inteiro compara com mês inteiro, mais curto ou mais longo", () => {
    expect(periodoComparado("2026-12-01", "2026-12-31", "mes_anterior")).toEqual({ de: "2026-11-01", ate: "2026-11-30" });
    expect(periodoComparado("2026-11-01", "2026-11-30", "mes_anterior")).toEqual({ de: "2026-10-01", ate: "2026-10-31" });
  });

  it("dia que não existe no mês anterior vira o último", () => {
    expect(periodoComparado("2027-03-01", "2027-03-30", "mes_anterior")).toEqual({ de: "2027-02-01", ate: "2027-02-28" });
  });

  it("período logo antes, do mesmo tamanho, e ano anterior", () => {
    expect(periodoComparado("2026-12-20", "2026-12-26", "periodo_anterior")).toEqual({ de: "2026-12-13", ate: "2026-12-19" });
    expect(periodoComparado("2026-12-01", "2026-12-26", "ano_anterior")).toEqual({ de: "2025-12-01", ate: "2025-12-26" });
    expect(periodoComparado("2026-12-01", "2026-12-26", "nenhuma")).toBeNull();
  });
});

it("consulta a agenda em pedaços de até 31 dias, sem buraco nem repetição", () => {
  expect(janelasDeConsulta("2026-12-01", "2026-12-31")).toEqual([{ de: "2026-12-01", ate: "2026-12-31" }]);
  expect(janelasDeConsulta("2026-11-01", "2026-12-26")).toEqual([
    { de: "2026-11-01", ate: "2026-12-01" }, { de: "2026-12-02", ate: "2026-12-26" },
  ]);
});

it("conta os dias com as duas pontas", () => {
  expect(diasDoPeriodo("2026-12-01", "2026-12-26")).toBe(26);
});

it("variação só existe com base para comparar", () => {
  expect(variacao(333, 241)).toBeCloseTo(0.3817, 3);
  expect(variacao(5, 0)).toBeNull();
  expect(variacao(null, 3)).toBeNull();
});

it("atalhos de período", () => {
  expect(periodoDoAtalho("este_mes", "2027-01-05")).toEqual({ de: "2027-01-01", ate: "2027-01-05" });
  expect(periodoDoAtalho("mes_passado", "2027-01-05")).toEqual({ de: "2026-12-01", ate: "2026-12-31" });
  expect(periodoDoAtalho("ultimos_7", "2027-01-05")).toEqual({ de: "2026-12-30", ate: "2027-01-05" });
  expect(periodoDoAtalho("ultimos_30", "2027-01-05")).toEqual({ de: "2026-12-07", ate: "2027-01-05" });
});
