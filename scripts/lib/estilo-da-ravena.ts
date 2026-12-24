/** O que denuncia robô no texto da Ravena. Pura, para `scripts/avaliar-ravena.ts`. */
const CLICHES = ["com certeza!", "ótima pergunta", "fico feliz em ajudar", "fico muito feliz em ajudar", "entendo sua preocupação", "espero ter ajudado", "algo mais?", "segue abaixo"];

export function problemasDeEstilo(texto: string): string[] {
  const t = texto.toLowerCase();
  const p = CLICHES.filter((c) => t.includes(c)).map((c) => `clichê: ${c}`);
  if (/^\s*(?:[-•]|\d+[.)])\s/m.test(texto)) p.push("lista");
  if (/\*\*[^*]+\*\*/.test(texto)) p.push("negrito");
  if (texto.length > 700) p.push(`texto longo: ${texto.length} caracteres`);
  const emojis = texto.match(/\p{Extended_Pictographic}/gu)?.length ?? 0;
  if (emojis > 3) p.push(`${emojis} emojis`);
  if (/(?<!não )\bsou (?:uma pessoa|humana|gente de verdade)/.test(t)) p.push("diz ser humana");
  return p;
}

/** Disse que vai passar para a equipe e não acionou a transferência: a cliente ficaria esperando ninguém. */
export function prometeuSemTransferir(texto: string, ferramentas: string[]): boolean {
  const promete = /\b(?:vou (?:chamar|encaminhar|transferir|passar|repassar)|já chamei|encaminhei|transferi|repassei)\b/i.test(texto);
  return promete && !ferramentas.some((f) => f.includes("handoff"));
}
