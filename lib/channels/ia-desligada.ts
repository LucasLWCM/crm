/**
 * A ASSISTENTE DESLIGADA NUM NÚMERO — `channel_sessions.metadata.ia_desligada_em`.
 *
 * Não é o canal desativado (`desativado.ts`), que some da caixa e recusa todo envio: aqui o WhatsApp segue
 * inteiro para a equipe, e só a assistente fica calada. O que chega nesse meio-tempo deixa pendência
 * (`lib/escalacao/pendencia-na-pausa.ts`); religar carimba `ia_religada_em` e a retomada
 * (`lib/escalacao/retomada-da-pausa.ts`) confere as conversas do período.
 *
 * Quem grava é `fn_definir_ia_do_canal`, que troca só estas chaves.
 */
import { instanteDoBanco } from "@/lib/tempo/agora";

export interface EstadoDaIa {
  desligadaEm: Date | null;
  religadaEm: Date | null;
}

export function estadoDaIa(metadata: unknown): EstadoDaIa {
  const { ia_desligada_em: off, ia_religada_em: on } = (metadata ?? {}) as Record<string, unknown>;
  const data = (v: unknown) => {
    const em = instanteDoBanco(v);
    return em === null ? null : new Date(em);
  };
  return {
    // Marca ilegível ainda é marca: na dúvida, a assistente não fala.
    desligadaEm: off === undefined || off === null ? null : (data(off) ?? new Date(0)),
    religadaEm: data(on),
  };
}

export const iaDesligada = (metadata: unknown): boolean => estadoDaIa(metadata).desligadaEm !== null;
