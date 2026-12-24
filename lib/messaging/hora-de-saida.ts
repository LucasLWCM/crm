/** Acima disto não é relógio desacertado: é hora errada na conversa, e segui-la prenderia toda resposta no futuro. */
const DESVIO_ACEITO_MS = 10 * 60 * 1000;

/**
 * A hora de uma mensagem que sai. A recebida traz a hora do canal e a enviada, a do servidor: com o
 * servidor atrasado, a resposta ficaria antes da pergunta, e a IA leria a conversa fora de ordem.
 */
export function horaDeSaida(ultimaMensagemEm: string | null | undefined, agora = Date.now()): string {
  const ultima = Date.parse(ultimaMensagemEm ?? "");
  const seguinte = ultima + 1;
  return new Date(seguinte > agora && ultima - agora <= DESVIO_ACEITO_MS ? seguinte : agora).toISOString();
}
