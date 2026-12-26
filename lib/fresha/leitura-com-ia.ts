import { generateObject } from "ai";
import type { z } from "zod";

import { podeGastarComIa } from "@/lib/ai/budget/pode-gastar";
import { computeCost } from "@/lib/ai/cost";
import { DEFAULT_CLASSIFIER_MODEL } from "@/lib/ai/gateway";
import { resolverModeloDoPonto } from "@/lib/ai/gateway-binding";
import { logInvocation } from "@/lib/ai/log-invocation";
import { logger } from "@/lib/logger";

/** Traduz uma mensagem curta em campos. Usa o modelo do ponto que já mede o clima da conversa. */
const PONTO = "sentiment_classify" as const;

/** `null` = sem orçamento, sem modelo ou sem resposta: quem chama não age. */
export async function lerComIa<T>(q: {
  organizationId: string;
  conversationId: string | null;
  esquema: z.ZodType<T>;
  instrucoes: string;
  pedido: string;
  quem: string;
}): Promise<T | null> {
  if (!(await podeGastarComIa(q.organizationId, PONTO)).pode) return null;
  const resolvido = await resolverModeloDoPonto(PONTO, q.organizationId, DEFAULT_CLASSIFIER_MODEL, {
    naFaltaUsarOPadraoDaOrganizacao: true,
  });
  if (!resolvido) return null;

  const inicio = Date.now();
  const registrar = (entrada: number, saida: number, custo: number | null, erro?: unknown) =>
    logInvocation({
      organization_id: q.organizationId,
      agent_id: null,
      conversation_id: q.conversationId,
      message_id: null,
      invocation_kind: PONTO,
      provider: resolvido.provider,
      model: resolvido.modelId,
      prompt_tokens: entrada,
      completion_tokens: saida,
      latency_ms: Date.now() - inicio,
      cost_cents: custo,
      ...(erro
        ? { finish_reason: "error", error_payload: { message: erro instanceof Error ? erro.message : String(erro) } }
        : {}),
    });
  try {
    const { object, usage } = await generateObject({
      model: resolvido.model,
      schema: q.esquema,
      system: q.instrucoes,
      prompt: q.pedido,
      // Modelos que raciocinam gastam daqui antes de escrever o JSON.
      maxOutputTokens: 1500,
      abortSignal: AbortSignal.timeout(25_000),
    });
    const entrada = usage.inputTokens ?? 0;
    const saida = usage.outputTokens ?? 0;
    registrar(
      entrada,
      saida,
      await computeCost({ model: resolvido.modelId, promptTokens: entrada, completionTokens: saida }),
    );
    return object as T;
  } catch (err) {
    registrar(0, 0, 0, err);
    logger.warn(`[${q.quem}] mensagem não interpretada`, {
      conversation_id: q.conversationId,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
