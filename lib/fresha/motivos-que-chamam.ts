/** Separado de `chamar-de-volta.ts` para a tela de Desempenho não carregar o envio. */
export const MOTIVOS_QUE_CHAMAM = ["depois", "parou", "preco"] as const;
export type MotivoQueChama = (typeof MOTIVOS_QUE_CHAMAM)[number];

/** Fica no cartão: é daqui que o Desempenho conta as recuperadas. */
export interface Chamada {
  motivo: MotivoQueChama;
  /** A última mensagem quando a conversa foi separada: a mesma promessa não é cobrada duas vezes. */
  leitura: string;
  em: string;
  /** `false`: a leitura disse que não valia mais, e nada saiu. */
  enviada: boolean;
}
