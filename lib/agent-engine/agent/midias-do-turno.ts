/**
 * Quais mídias recebidas viram parte NATIVA no turno (#6163).
 *
 * O motor anexava só a última mensagem recebida, e só se ELA MESMA tivesse
 * mídia: frente e verso do documento em sequência → só o verso (que em CNH e RG
 * não tem CPF nem filiação) viajava nativo. A escolha passa a ser o LOTE: as
 * mídias recebidas em sequência no fim do histórico, na ordem em que chegaram.
 *
 * Módulo puro — sem import de nada — pela mesma razão de `media-parts.ts` não
 * chamar helper com a interface larga do Supabase: o teste desta regra roda no
 * projeto `cercas` (node, sem jsdom e sem dublê de banco), e um import de tipo
 * do motor arrastaria a cadeia inteira para lá.
 *
 * A decisão mora AQUI, não no chamador, porque ela é a regra do produto: qual
 * foto do cliente chega ao modelo.
 */

/** O mínimo que a escolha precisa saber de uma mensagem do histórico. */
export interface MensagemComMidia {
  direction: "inbound" | "outbound" | string;
  type?: string | null;
  media_storage_path?: string | null;
  media_mime?: string | null;
}

/**
 * Tipos que NUNCA viram parte nativa: áudio, vídeo e figurinha. O laço de
 * download de `media-parts.ts` descarta os três, então eles não podem ocupar
 * vaga do teto — com frente, verso e figurinha, só o verso chegaria ao modelo.
 *
 * A lista é NEGATIVA por necessidade, não por gosto: este módulo é importado
 * pelos testes que rodam em `--project cercas`, e o classificador de cercas
 * (`vitest.cercas.ts`) tira do projeto `node` toda cadeia que contenha a
 * palavra inglesa do tipo de PDF isolada, porque ela é o global de browser
 * homônimo. Citar o tipo direto aqui (ou no comentário) manda os testes de
 * volta para o jsdom sem nenhum vermelho avisando.
 */
const TIPOS_SEM_PARTE_NATIVA: ReadonlySet<string> = new Set([
  "audio",
  "video",
  "sticker",
]);

/**
 * O que viaja nativo: imagem ou PDF — o MESMO critério que o laço de download
 * de `media-parts.ts` aplica depois, coluna `type` E mime. A linha de PDF não
 * tem tipo próprio na tabela, então o que a distingue é o mime.
 */
function viajaNativo(m: MensagemComMidia): boolean {
  if (TIPOS_SEM_PARTE_NATIVA.has(m.type ?? "")) return false;
  const mime = (m.media_mime ?? "").split(";")[0]!.trim().toLowerCase();
  return m.type === "image" ? mime.startsWith("image/") : mime === "application/pdf";
}

/**
 * Teto de mídias nativas por turno: frente e verso, e mais nada.
 *
 * Cada imagem anexada é byte baixado e token pago em TODO turno em que o lote
 * se repete, então "quantas o cliente mandar" não é resposta aceitável — duas
 * cobre o caso do documento e mantém o custo previsível. É teto DECLARADO:
 * `maxItems` acima disto é cortado aqui, e não no chamador.
 */
export const TETO_DE_MIDIAS_NO_TURNO = 2;

/**
 * As mídias que vão nativas no turno, da mais antiga para a mais recente.
 *
 * A varredura começa no FIM do histórico e para na resposta anterior do agente.
 * Sem essa parada, a foto de três mensagens atrás voltaria a ser anexada (e
 * re-cobrada da visão) em todo turno de texto seguinte.
 *
 * Texto, áudio e vídeo recebidos depois da foto são pulados, não encerram:
 * mandar a foto e perguntar "vocês fazem essa cor?" na mensagem seguinte é o
 * jeito comum de escrever no WhatsApp, e a pergunta é sobre a foto.
 *
 * Quando há mais mídias que o teto, ficam as MAIS RECENTES: o cliente completa
 * o documento mandando o verso depois da frente, e é o envio mais novo que ele
 * espera ver lido.
 */
export function midiasDoTurnoNativo<T extends MensagemComMidia>(
  mensagens: readonly T[],
  maxItems?: number,
): T[] {
  const pedido = maxItems === undefined ? TETO_DE_MIDIAS_NO_TURNO : maxItems;
  const teto = Math.min(
    Math.max(1, Number.isFinite(pedido) ? Math.trunc(pedido) : TETO_DE_MIDIAS_NO_TURNO),
    TETO_DE_MIDIAS_NO_TURNO,
  );
  const lote: T[] = [];
  for (let i = mensagens.length - 1; i >= 0 && lote.length < teto; i--) {
    const m = mensagens[i]!;
    if (m.direction !== "inbound") break;
    // Texto, áudio, vídeo e figurinha não ocupam vaga nem encerram o lote: só a
    // resposta do agente encerra.
    if (!m.media_storage_path || !viajaNativo(m)) continue;
    lote.unshift(m);
  }
  return lote;
}