import { FRASE_DO_MOTIVO, type MotivoDaPassagem } from "./passagem";

const TETO = 220;

/** Um parágrafo só: as frases inteiras que couberem ou, sem nenhuma, as palavras que couberem. */
export function encurtar(texto: string | null | undefined): string | null {
  const limpo = (texto ?? "").replace(/\s+/g, " ").trim();
  if (limpo.length <= TETO) return limpo || null;
  const cabe = limpo.slice(0, TETO);
  const frases = /^.*[.!?](?=\s)/.exec(cabe)?.[0];
  return frases ?? `${cabe.slice(0, cabe.lastIndexOf(" ")).replace(/[,;:.]$/, "")}…`;
}

/** Por que a conversa foi para a equipe. Sem o texto de quem passou, a frase do motivo e o que a cliente quer. */
export function motivoCurto(p: { content: string | null; title: string | null; motivo_codigo: MotivoDaPassagem }): string {
  const frase = FRASE_DO_MOTIVO[p.motivo_codigo];
  return encurtar(p.content) ?? encurtar(p.title ? `${frase}: ${p.title}` : frase)!;
}
