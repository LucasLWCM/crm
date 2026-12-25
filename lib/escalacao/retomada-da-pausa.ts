/**
 * Retomada quando a pausa do atendimento manual VENCE.
 *
 * Quem da equipe responde pelo celular cala a assistente por 1 hora (`atendimento-manual.ts`). A
 * hora passava e ninguém olhava a conversa: a cliente que mandou os dados nesse meio-tempo ficava
 * sem resposta até escrever de novo. Aqui a pausa vencida passa pela mesma retomada do botão
 * "Devolver ao automático" (`retomada-ao-devolver.ts`), uma vez só por pausa. Só vale para o agente
 * com `resume_on_handback` ligado.
 */
import { createHash } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { idsDeOrgsParadas } from "@/lib/organizacao/operante";

import { PRAZO_DO_SILENCIO_MS } from "./atendimento-manual";
import { TIPOS_QUE_NAO_SAO_FALA_FILTRO } from "./devolucao-ao-rodizio";
import { eFalaDaEquipe, ultimaFalaEDaEquipe, type MensagemParaRegua } from "./fala-da-equipe";
import { IDADE_MAXIMA_DA_PENDENCIA_MS } from "./pendencia-na-pausa";
import { agendarRetomadaAoDevolver, createSupabaseRetomadaAoDevolverDb } from "./retomada-ao-devolver";

/** Cobre a noite (pausa vencida às 20h espera as 8h) sem acordar conversa velha. */
const PROCURA_ATE_MS = 14 * 60 * 60_000;
const LOTE = 50;
/** Sem ninguém esperando resposta, mensagem por iniciativa própria só de dia. */
const HORARIO_DE_PUXAR_CONVERSA = { de: 8, ate: 20 };

const TERMINA_EM_PERGUNTA = /\?[^\p{L}\p{N}]*$/u;
/** Saudação do WhatsApp Business: sai do celular, mas ninguém a escreveu. */
const MENSAGEM_AUTOMATICA = /mensagem autom[aá]tica/i;

export interface FalaDaConversa extends MensagemParaRegua {
  body: string | null;
  em: Date;
}

export function decidirRetomadaDaPausa(f: {
  /** Da mais nova para a mais velha, sem reação nem aviso de sistema. */
  falas: readonly FalaDaConversa[];
  silenciadaAte: Date;
  agora: Date;
  fuso: string;
}): "retomar" | "esperar" | "nada" {
  const ultima = f.falas[0];
  const daEquipe = f.falas.find(eFalaDaEquipe);
  if (!ultima || !daEquipe) return "nada";
  const agora = f.agora.getTime();
  // Resposta pelo CRM cala só 5 minutos; a retomada dá à equipe a mesma hora do celular.
  if (agora < Math.max(f.silenciadaAte.getTime(), daEquipe.em.getTime() + PRAZO_DO_SILENCIO_MS)) return "esperar";
  if (ultima.direction === "inbound") return "retomar";
  if (!ultimaFalaEDaEquipe(ultima)) return "nada";

  const daCliente = f.falas.find((m) => m.direction === "inbound");
  if (!daCliente || agora - daCliente.em.getTime() > IDADE_MAXIMA_DA_PENDENCIA_MS) return "nada";
  const texto = ultima.body ?? "";
  if (TERMINA_EM_PERGUNTA.test(texto) && !MENSAGEM_AUTOMATICA.test(texto)) return "nada";

  const hora = Number(new Intl.DateTimeFormat("en-US", { timeZone: f.fuso, hour: "2-digit", hourCycle: "h23" }).format(f.agora));
  return hora >= HORARIO_DE_PUXAR_CONVERSA.de && hora < HORARIO_DE_PUXAR_CONVERSA.ate ? "retomar" : "esperar";
}

const PALAVRAS_DE_ENCERRAMENTO = new Set(
  ("ok okay certo combinado perfeito otimo otima beleza blz ta bom boa dia tarde noite semana obrigada obrigado obg brigada brigado " +
    "agradeco muito mto pela pelo atencao atendimento feliz natal ano novo boas festas um uma e a o pra para voce voces vc vcs todos " +
    "tambem tbm igualmente amem tchau ate mais logo beijo beijos bjs abraco abracos imagina de nada").split(" "),
);

/** Depois da equipe, a cliente só agradeceu ou se despediu: nada de novo para responder. */
export function clienteSoEncerrou(falas: readonly FalaDaConversa[]): boolean {
  const fim = falas.findIndex((m) => m.direction !== "inbound");
  const textos = falas.slice(0, fim === -1 ? falas.length : fim).map((m) => m.body);
  return (
    textos.length > 0 &&
    textos.every((t) => {
      if (!t?.trim() || /[?\d]/.test(t)) return false;
      const palavras = t.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/\p{L}+/gu) ?? [];
      return palavras.every((p) => PALAVRAS_DE_ENCERRAMENTO.has(p));
    })
  );
}

/** Id estável da pausa: vira o `source_event_id` do turno, que a fila não aceita duas vezes. */
export function idDaPausa(conversationId: string, silenciadaAte: string): string {
  const h = createHash("sha256").update(`pausa-vencida:${conversationId}:${silenciadaAte}`).digest("hex");
  const variante = ((parseInt(h[16]!, 16) & 3) | 8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variante}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Devolve quantas conversas foram retomadas. Uma conversa com erro não segura as outras. */
export async function retomarPausasVencidas(admin: SupabaseClient, agora: Date = new Date()): Promise<number> {
  const { data, error } = await admin
    .from("conversations")
    .select("id, organization_id, bot_silenced_until, organizations(timezone)")
    .eq("is_group", false)
    .is("assigned_to_user_id", null)
    .in("status", ["open", "pending", "claimed", "ai_handling"])
    .lte("bot_silenced_until", agora.toISOString())
    .gte("bot_silenced_until", new Date(agora.getTime() - PROCURA_ATE_MS).toISOString())
    .order("bot_silenced_until", { ascending: false })
    .limit(LOTE);
  if (error) throw new Error(`conversations: ${error.message}`);
  if (!data?.length) return 0;

  const paradas = new Set(await idsDeOrgsParadas(admin));
  const db = createSupabaseRetomadaAoDevolverDb(admin);
  let retomadas = 0;
  for (const c of data as unknown as Array<{
    id: string;
    organization_id: string;
    bot_silenced_until: string;
    organizations: { timezone: string | null } | null;
  }>) {
    if (paradas.has(c.organization_id)) continue;
    try {
      const { data: falas, error: erroDasFalas } = await admin
        .from("messages")
        .select("direction, sent_via, body, created_at")
        .eq("organization_id", c.organization_id)
        .eq("conversation_id", c.id)
        .not("type", "in", TIPOS_QUE_NAO_SAO_FALA_FILTRO)
        .order("sent_at", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(20);
      if (erroDasFalas) throw new Error(erroDasFalas.message);

      const conversa: FalaDaConversa[] = (falas ?? []).map((m) => ({ ...m, em: new Date(m.created_at) }));
      const decisao = decidirRetomadaDaPausa({
        falas: conversa,
        silenciadaAte: new Date(c.bot_silenced_until),
        agora,
        fuso: c.organizations?.timezone || "America/Sao_Paulo",
      });
      if (decisao === "esperar") continue;
      if (decisao === "retomar") {
        const desfecho = await agendarRetomadaAoDevolver(db, {
          organizationId: c.organization_id,
          conversationId: c.id,
          eventId: idDaPausa(c.id, c.bot_silenced_until),
          pausaVencida: true,
          clienteSoEncerrou: clienteSoEncerrou(conversa),
        });
        if (desfecho.kind === "enfileirado") retomadas++;
        logger.info("[retomada-da-pausa] pausa vencida", {
          organization_id: c.organization_id,
          conversation_id: c.id,
          desfecho: desfecho.kind === "pulado" ? desfecho.motivo : desfecho.kind,
        });
      }
      // Pausa tratada sai da procura. Se a equipe respondeu agora, a pausa é outra e fica.
      const { error: erroDaBaixa } = await admin
        .from("conversations")
        .update({ bot_silenced_until: null })
        .eq("organization_id", c.organization_id)
        .eq("id", c.id)
        .eq("bot_silenced_until", c.bot_silenced_until);
      if (erroDaBaixa) throw new Error(erroDaBaixa.message);
    } catch (err) {
      logger.error("[retomada-da-pausa] conversa não retomada", {
        organization_id: c.organization_id,
        conversation_id: c.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return retomadas;
}
