import type { SupabaseClient } from "@supabase/supabase-js";

import { idDaOcorrencia } from "@/lib/agendamento-mensagem/envio";
import { mudarIa } from "@/lib/channels/mudar-ia";
import { logger } from "@/lib/logger";

import { FUSO_DO_SALAO } from "./confirmacao-de-horario";
import { lerOrdem } from "./leitura-da-ordem";
import { canaisDeAtendimento } from "./numero-do-salao";
import { JANELA_DAS_ORDENS_MS, type EventoDaAgenda, type Ordem, type PortasDasOrdens } from "./ordens-do-gerente";
import { lido, whatsappDaGerencia } from "./whatsapp-da-gerencia";

/** O mundo real das ordens do gerente: agenda da Fresha, banco, IA e WhatsApp. */
const SHIRLEY = "2715506";
const COLUNAS =
  "id, mensagem_id, tipo, status, pedido, alvos, previas, previa_em, enviada_em, conversation_id, avisada_em, para_dia, para_hora";

async function fresha<T>(metodo: string, caminho: string, corpo?: unknown): Promise<T> {
  const base = (process.env.FRESHA_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
  const r = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: { "x-api-key": (process.env.FRESHA_API_KEY ?? "").trim(), "content-type": "application/json" },
    ...(corpo ? { body: JSON.stringify(corpo) } : {}),
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  if (!r.ok) throw new Error(`a agenda da Fresha não respondeu (${r.status})`);
  return (await r.json()) as T;
}

export function portasDasOrdens(admin: SupabaseClient, organizationId: string, telefoneDaGerencia: string, requestId: string): PortasDasOrdens {
  const tabela = () => admin.from("ordens_do_gerente");
  const zap = whatsappDaGerencia(admin, organizationId, telefoneDaGerencia);
  const agendamento = (id: string) => `/agendamentos/${encodeURIComponent(id)}`;

  const situacao = async (id: string) => {
    const r = await fresha<{ status?: string; start?: string }>("GET", agendamento(id));
    if (!r.status || !r.start) throw new Error("a Fresha não disse o estado do agendamento");
    return { inicio: r.start.slice(0, 16), cancelado: r.status === "CANCELLED" };
  };

  return {
    agora: () => new Date(),
    esperar: (ms) => new Promise((r) => setTimeout(r, ms)),
    canalPronto: async () => Boolean(await zap.canal("shirley")),
    novas: async () => {
      const desde = new Date(Date.now() - JANELA_DAS_ORDENS_MS).toISOString();
      const mensagens = await zap.mensagens(desde, 500);
      if (mensagens.length === 0) return [];
      // A linha nasce depois da mensagem: as desta janela estão todas aqui.
      const vistas = lido(
        await tabela().select("mensagem_id").eq("organization_id", organizationId).gte("created_at", desde).limit(1000),
      );
      const ja = new Set((vistas ?? []).map((v) => v.mensagem_id as string));
      return mensagens.filter((m) => !ja.has(m.id));
    },
    registrar: async (msg, tipo, status, pedido) => {
      const { data, error } = await tabela()
        .insert({ organization_id: organizationId, mensagem_id: msg.id, tipo, status, pedido })
        .select(COLUNAS)
        .single();
      if (error?.code === "23505") return null;
      return lido({ data, error }) as unknown as Ordem;
    },
    abertas: async () =>
      (lido(
        await tabela()
          .select(COLUNAS)
          .eq("organization_id", organizationId)
          .in("status", ["incompleta", "a_confirmar", "executando", "aguardando"])
          .order("created_at", { ascending: false })
          .limit(50),
      ) ?? []) as unknown as Ordem[],
    gravar: async (ordem, campos) => {
      const mudadas = lido(
        await tabela()
          .update({ ...campos, mudou_em: new Date().toISOString() })
          .eq("organization_id", organizationId)
          .eq("id", ordem.id)
          .eq("status", ordem.status)
          .select("id"),
      );
      if (mudadas?.length !== 1) throw new Error("a ordem mudou durante a rodada");
      Object.assign(ordem, campos);
    },
    orcamentos: async () => {
      const abertos =
        lido(
          await admin
            .from("orcamentos_de_mechas")
            .select("status, perguntas")
            .eq("organization_id", organizationId)
            .in("status", ["pendente", "a_confirmar"])
            .limit(200),
        ) ?? [];
      const perguntas = abertos.flatMap((o) => (o.perguntas as string[] | null) ?? []);
      return { perguntas, aberto: perguntas.length > 0, aConfirmar: abertos.some((o) => o.status === "a_confirmar") };
    },
    avisoDepoisDe: zap.avisoDepoisDe,
    ler: (texto, anterior) => lerOrdem(organizationId, null, texto, anterior, new Date()),
    ravena: () => canaisDeAtendimento(admin, organizationId),
    mudarRavena: async (ligada, numero) => {
      const canais = (await canaisDeAtendimento(admin, organizationId)).filter((c) => !numero || c.numero === numero).map((c) => c.id);
      if (canais.length === 0) throw new Error("nenhum número com a assistente");
      return mudarIa(admin, { organizationId, canais, ligada, requestId, usuario: null });
    },
    agenda: (de, ate) => fresha<EventoDaAgenda[]>("GET", `/agendamentos?inicio=${de}&fim=${ate}&profissional_id=${SHIRLEY}`),
    encaixe: async (id, dia, hora) =>
      (await fresha<{ recusa: string | null }>("GET", `${agendamento(id)}/encaixe?dia=${dia}&hora=${encodeURIComponent(hora)}`)).recusa,
    fechar: async (dia, de, ate) => void (await fresha("POST", "/fechamentos", { data: dia, de, ate })),
    reabrir: async (dia) => (await fresha<{ reabertos: number }>("DELETE", `/fechamentos?dia=${dia}`)).reabertos,
    cancelar: async (id) => {
      try {
        if ((await situacao(id)).cancelado) return true;
        // Quem avisa a cliente é a mensagem do WhatsApp; a Fresha não manda outra.
        await fresha("POST", `${agendamento(id)}/cancelar`, { avisar_cliente: false }).catch(() => null);
        // A resposta pode se perder depois de a Fresha ter cancelado: quem decide é o estado final.
        return (await situacao(id)).cancelado;
      } catch (err) {
        logger.warn("[ordens-do-gerente] cancelamento sem confirmação", { error: err instanceof Error ? err.message : String(err) });
        return false;
      }
    },
    situacao,
    respondeuEm: async (ordem) => {
      if (!ordem.conversation_id || !ordem.enviada_em) return null;
      const [m] =
        lido(
          await admin
            .from("messages")
            .select("created_at")
            .eq("organization_id", organizationId)
            .eq("conversation_id", ordem.conversation_id)
            .eq("direction", "inbound")
            .gt("created_at", ordem.enviada_em)
            .order("created_at", { ascending: false })
            .limit(1),
        ) ?? [];
      return (m?.created_at as string | undefined) ?? null;
    },
    idPara: (dona, chave) => idDaOcorrencia(dona, chave),
    falarComGerente: async (id, texto) => (await zap.enviar(id, "shirley", telefoneDaGerencia, null, texto)).ok,
    falarComCliente: async (_ordem, id, visita, texto) => {
      const r = await zap.enviar(id, "shirley", visita.telefone ?? "", visita.nome, texto);
      return r.ok ? { ok: true, conversation_id: r.conversa.conversation_id } : { ok: false };
    },
  };
}

/** As horas que a gerência autorizou oferecer nesta conversa: a agenda as aceita mesmo fora do ritmo. */
export async function horasDaGerencia(admin: SupabaseClient, organizationId: string, conversaId: string): Promise<string[]> {
  const { data, error } = await admin
    .from("ordens_do_gerente")
    .select("para_hora")
    .eq("organization_id", organizationId)
    .eq("conversation_id", conversaId)
    .eq("status", "aguardando")
    .gte("para_dia", new Date().toLocaleDateString("sv-SE", { timeZone: FUSO_DO_SALAO }));
  if (error) {
    logger.warn("[ordens-do-gerente] não li a hora autorizada; a agenda segue com as regras normais", { error: error.message });
    return [];
  }
  return (data ?? []).flatMap((o) => (o.para_hora ? [o.para_hora as string] : []));
}
