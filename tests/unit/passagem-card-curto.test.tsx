// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PassagemCard } from "@/components/inbox/PassagemCard";
import { montarCartoesDaPassagem, type PassagemDaConversa } from "@/lib/escalacao/cartao-da-passagem";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (t: string) => t }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useLocaleDeData: () => undefined }));

/** O cartão era maior que a conversa. Agora é um parágrafo com o porquê. */
const passagem: PassagemDaConversa = {
  id: "p1", origem: "ferramenta_do_modelo", motivo_codigo: "critical_stage", title: "Penteado e maquiagem",
  body: "RESUMO COMPRIDO", notes: "FALA DA CLIENTE", content: "Ela quer penteado, que é com a equipe.",
  tentativas: [{ o_que: "TENTATIVA" }], cliente_avisado: true, aviso_motivo_codigo: null, caso_id: null,
  criado_em: "2026-12-26T15:00:00.000Z", reconhecido_em: null, reconhecido_por: null,
};
const mostrar = (extra: Partial<PassagemDaConversa> = {}) => {
  const cartao = montarCartoesDaPassagem([{ ...passagem, ...extra }], { usuarioId: "u", donoId: null, donoNome: null })[0]!;
  render(<PassagemCard cartao={cartao} contatoId="c" onAssumir={() => {}} assumindo={false} />);
  return screen.getByTestId("cartao-passagem").textContent!;
};

describe("cartão da passagem na tela", () => {
  afterEach(cleanup);
  it("só o porquê e o botão", () => {
    const texto = mostrar();
    expect(screen.getByTestId("passagem-motivo").textContent).toBe("Ela quer penteado, que é com a equipe.");
    expect(texto).not.toMatch(/RESUMO|FALA|TENTATIVA|etapa que pede|já foi avisado/);
    expect(screen.getByTestId("passagem-assumir")).toBeTruthy();
  });
  it("sem o texto de quem passou, a frase do motivo e o que ela quer", () => {
    mostrar({ content: null, motivo_codigo: "requested_human" });
    expect(screen.getByTestId("passagem-motivo").textContent).toBe("O cliente pediu para falar com uma pessoa: Penteado e maquiagem");
  });
  it("cliente que não foi avisada continua em destaque", () => {
    expect(mostrar({ cliente_avisado: false })).toContain("NÃO foi avisado");
  });
});
