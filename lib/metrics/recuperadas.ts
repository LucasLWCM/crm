/**
 * Quem voltou por causa do follow-up: recebeu uma mensagem de `lib/fresha/chamar-de-volta.ts` e agendou em
 * até 15 dias. A marca fica no cartão quando o horário aparece na agenda; aqui só se decide e se soma.
 */
import type { Chamada, MotivoQueChama } from "@/lib/fresha/motivos-que-chamam";

import type { Periodo } from "./painel-do-salao";

const PRAZO_MS = 15 * 86_400_000;

export interface Recuperada {
  em: string;
  motivo: MotivoQueChama;
  valor_centavos: number;
}

export interface CartaoChamado {
  contato: string;
  chamadas: Chamada[];
  recuperada: Recuperada | null;
  /** Valor do cartão, conhecido quando ela já veio. */
  valorCentavos: number | null;
  situacao: "marcada" | "veio" | "outra";
}

export interface ResumoDasRecuperadas {
  chamadas: number;
  agendaram: number;
  valor_centavos: number;
  por_motivo: Record<MotivoQueChama, number>;
}

export function recuperacao(
  dados: { chamadas?: Chamada[]; recuperada?: Recuperada } | null,
  valorCentavos: number,
  agora: Date,
): Recuperada | null {
  const ultima = dados?.chamadas?.filter((c) => c.enviada).at(-1);
  if (!ultima || agora.getTime() - Date.parse(ultima.em) > PRAZO_MS) return null;
  if (dados?.recuperada && dados.recuperada.em >= ultima.em) return null;
  return { em: agora.toISOString(), motivo: ultima.motivo, valor_centavos: valorCentavos };
}

export function resumoDasRecuperadas(cartoes: CartaoChamado[], periodo: Periodo, fuso: string): ResumoDasRecuperadas {
  const dentro = (instante: string) => {
    const dia = new Date(instante).toLocaleDateString("sv-SE", { timeZone: fuso });
    return dia >= periodo.de && dia <= periodo.ate;
  };
  const chamadas = cartoes.filter((c) => c.chamadas.some((x) => x.enviada && dentro(x.em)));
  const resumo: ResumoDasRecuperadas = {
    chamadas: new Set(chamadas.map((c) => c.contato)).size,
    agendaram: 0,
    valor_centavos: 0,
    por_motivo: { depois: 0, parou: 0, preco: 0 },
  };
  for (const c of cartoes) {
    if (!c.recuperada || !dentro(c.recuperada.em)) continue;
    resumo.agendaram += 1;
    resumo.por_motivo[c.recuperada.motivo] += 1;
    if (c.situacao === "veio") resumo.valor_centavos += c.valorCentavos ?? c.recuperada.valor_centavos;
    if (c.situacao === "marcada") resumo.valor_centavos += c.recuperada.valor_centavos;
  }
  return resumo;
}
