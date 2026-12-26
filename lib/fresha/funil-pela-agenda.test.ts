import { describe, expect, it } from "vitest";

import { chaveDoContato, situacaoPelaAgenda, visitasDoNegocio, type Visita } from "./funil-pela-agenda";

const DESDE = "2026-12-20T08:00";
const HOJE = "2026-12-22";
const v = (inicio: string, status: string, servico = "Corte de cabelo", preco = 22000, id = inicio): Visita => ({
  agendamento_id: id,
  cliente: "556788887777",
  inicio,
  status,
  servico,
  preco_centavos: preco,
});
const situacao = (...visitas: Visita[]) => situacaoPelaAgenda(visitas, DESDE, HOJE);

describe("etapa do funil pela agenda da Fresha", () => {
  it("horário marcado é agendado, e nenhuma venda ainda", () => {
    expect(situacao(v("2026-12-29T09:00", "UNCONFIRMED"))).toMatchObject({ etapa: "agendado", valorCentavos: 0 });
  });

  it("compareceu soma tudo o que foi feito na visita", () => {
    expect(
      situacao(v("2026-12-21T09:00", "COMPLETED"), v("2026-12-21T10:30", "COMPLETED", "Tratamento", 15000)),
    ).toMatchObject({ etapa: "compareceu", valorCentavos: 37000 });
  });

  it("quem compareceu e já saiu com o próximo horário marcado conta como venda", () => {
    expect(situacao(v("2026-12-21T09:00", "COMPLETED"), v("2027-01-20T09:00", "CONFIRMED"))?.etapa).toBe("compareceu");
  });

  it.each(["Avaliação", "Teste de mechas"])("%s feita vira orçamento pendente", (servico) => {
    expect(situacao(v("2026-12-21T09:00", "COMPLETED", servico, 4000))?.etapa).toBe("orcamento");
  });

  it("teste junto com corte também espera o orçamento", () => {
    expect(
      situacao(v("2026-12-21T09:00", "COMPLETED"), v("2026-12-21T10:30", "COMPLETED", "Teste de mechas", 0))?.etapa,
    ).toBe("orcamento");
  });

  it("depois do teste, marcar as mechas volta para agendado e fazê-las fecha com o total gasto", () => {
    const teste = v("2026-12-21T09:00", "COMPLETED", "Teste de mechas", 4000);
    expect(situacao(teste, v("2026-12-28T09:00", "CONFIRMED", "Mechas", 40000))?.etapa).toBe("agendado");
    expect(situacao(teste, v("2026-12-22T09:00", "COMPLETED", "Mechas", 40000))).toMatchObject({
      etapa: "compareceu",
      valorCentavos: 44000,
    });
  });

  it("faltou vai para follow-up, e volta para agendado se remarcar", () => {
    const falta = v("2026-12-21T09:00", "NO_SHOW");
    expect(situacao(falta)?.etapa).toBe("follow_up");
    expect(situacao(falta, v("2026-12-29T09:00", "UNCONFIRMED"))?.etapa).toBe("agendado");
  });

  it("não usa visita de antes desta conversa, nem horário passado que ninguém fechou", () => {
    expect(situacao(v("2026-12-19T09:00", "COMPLETED"))).toBeNull();
    expect(situacao(v("2026-12-21T09:00", "UNCONFIRMED"))).toBeNull();
  });
});

describe("quem escreveu no dia do atendimento", () => {
  it("conta a visita que já tinha começado quando a conversa abriu", () => {
    expect(situacaoPelaAgenda([v("2026-12-20T07:57", "COMPLETED")], DESDE, HOJE)?.etapa).toBe("compareceu");
  });

  it("não conta de novo a visita que já fechou outro negócio dela", () => {
    const visita = v("2026-12-20T07:57", "COMPLETED", "Corte de cabelo", 22000, "77");
    expect(situacaoPelaAgenda([visita], DESDE, HOJE, new Set(["77"]))).toBeNull();
  });

  it("guarda o dia do último horário marcado", () => {
    expect(situacao(v("2026-12-29T09:00", "CONFIRMED"), v("2027-01-20T09:00", "CONFIRMED"))?.dia).toBe("2027-01-20");
  });
});

describe("visitas do negócio", () => {
  const dela = v("2026-12-21T09:00", "COMPLETED", "Corte de cabelo", 22000, "77");

  it("acha pelo telefone", () => {
    expect(visitasDoNegocio([dela], "556788887777", [])).toEqual([dela]);
  });

  it("acha pelo agendamento já conhecido quando a equipe trocou o telefone na Fresha", () => {
    expect(visitasDoNegocio([dela], "556799990000", ["77"])).toEqual([dela]);
    expect(visitasDoNegocio([dela], "556799990000", ["78"])).toEqual([]);
  });

  it("agendamento de cadastro sem telefone não cai em qualquer cliente", () => {
    expect(visitasDoNegocio([{ ...dela, cliente: null }], "556799990000", [])).toEqual([]);
  });
});

describe("chave da cliente", () => {
  it("ignora formatação e o nono dígito, e cai no contato quando não há telefone", () => {
    expect(chaveDoContato("+55 (67) 98888-7777", "c1")).toBe("556788887777");
    expect(chaveDoContato("556788887777", "c1")).toBe("556788887777");
    expect(chaveDoContato(null, "c1")).toBe("contato:c1");
  });
});
