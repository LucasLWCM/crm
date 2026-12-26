import type { NumeroDeAtendimento } from "./numero-do-salao";

/**
 * "DESLIGA A RAVENA" PELO WHATSAPP DA GERÊNCIA — lido por regra, sem IA.
 *
 * Só vale quando a frase inteira é o pedido: qualquer palavra fora da lista ("não", "amanhã", "às 18h") deixa
 * de ser ordem e vira a pergunta, porque ligar ou desligar age na hora, sem o "sim".
 */
export interface OrdemDaRavena {
  ligar: boolean;
  /** `null` = todos os números. */
  numero: NumeroDeAtendimento | null;
}

const NOME = "(?:h?ravenn?a|havena|ia|robo|assistente)";
/** A transcrição do áudio troca o nome por estas; sozinhas não bastam para puxar conversa. */
const NOME_NO_AUDIO = /\b(venda|vena|avena)\b/;
const DESLIGA = "(?:desativ(?:a|e|ar)|deslig(?:a|ue|ar)|paus(?:a|e|ar))";
const LIGA = "(?:(?:re)?ativ(?:a|e|ar)|(?:re)?lig(?:a|ue|ar)|volt(?:a|e|ar))";
const ESTADO = "(?:(?:des)?ligada|(?:des)?ativada|pausada|atendendo)";
const PARA_DE_ATENDER = /\b(para|pare|parar) de (atender|responder)\b/;
const SO_A_EQUIPE = /\b(so|somente|apenas) (a |as |o |os )?(recepcionistas?|recepcao|equipe|meninas)\b/;
const COM_NOME = new RegExp(`\\b${NOME}\\b`);
const E_DESLIGAR = new RegExp(`\\b${DESLIGA}\\b`);
const E_LIGAR = new RegExp(`\\b${LIGA}\\b`);
/** "Liga", "pausa" e "volta" servem para muita coisa: pedem o nome dela ou o atendimento junto. */
const VAGO = /\b(lig(a|ue|ar)|paus(a|e|ar)|volt(a|e|ar))\b/;
const ATENDIMENTO = /\b(atend\w+|respond\w+)\b/;
const PALAVRAS = new RegExp(
  `^(?:${NOME}|venda|vena|avena|${DESLIGA}|${LIGA}|para|pare|parar|atend(?:er|e|a|endo|imento|imentos)|respond(?:er|e|a|endo)|` +
    "so|somente|apenas|recepcionistas?|recepcao|equipe|meninas|deix(?:a|e|ar)|fi(?:ca|que|car|cando)|shirley|salao|atemporal|" +
    "whats|whatsapps?|zap|numeros?|clientes|dois|duas|todos|todas|ambos|a|o|as|os|e|de|da|do|das|dos|no|na|nos|nas|em|ao|aos|pra|" +
    "por|favor|gentileza|enquanto|agora|hoje|ja|ai|aqui|oi|ola|bom|boa|dia|tarde|noite|ta|ok|obrigad[ao]|pode|poderia|consegue|" +
    "eu|quero|queria|preciso|gostaria|que|voce|vai|vou|mim|novo|novamente|normal|normalmente|vez)$",
);
const FALA_DELA = new RegExp(
  `\\b(?:${DESLIGA}|${LIGA}|${ESTADO})(?: \\w+){0,3} ${NOME}\\b|\\b${NOME}(?: \\w+){0,3} (?:${DESLIGA}|${LIGA}|${ESTADO})\\b`,
);

/** `null` = não é sobre ligar ou desligar a Ravena. `"duvida"` = é, mas não dá para agir com certeza. */
export function lerOrdemDaRavena(texto: string): OrdemDaRavena | "duvida" | null {
  const t = texto.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z0-9?]+/g, " ").replace(/\?/g, " ? ").replace(/\s+/g, " ").trim();
  if (!t) return null;
  const palavras = t.split(" ");
  const pergunta = palavras.includes("?") && !/\b(pode|poderia|consegue)\b/.test(t);
  const desligar = E_DESLIGAR.test(t) || PARA_DE_ATENDER.test(t) || SO_A_EQUIPE.test(t);
  const ligar = E_LIGAR.test(t);
  const comNome = COM_NOME.test(t) || NOME_NO_AUDIO.test(t);
  const claro =
    !pergunta &&
    desligar !== ligar &&
    palavras.every((p) => p === "?" || PALAVRAS.test(p)) &&
    (!VAGO.test(t) || comNome || ATENDIMENTO.test(t));
  if (claro) {
    const shirley = /\bshirley\b/.test(t);
    const salao = /\b(salao|atemporal)\b/.test(t);
    return { ligar, numero: shirley === salao ? null : shirley ? "shirley" : "salao" };
  }
  return FALA_DELA.test(t) || (COM_NOME.test(t) && (PARA_DE_ATENDER.test(t) || SO_A_EQUIPE.test(t))) ? "duvida" : null;
}
