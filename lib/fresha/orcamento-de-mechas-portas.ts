import type { SupabaseClient } from "@supabase/supabase-js";

import { idDaOcorrencia } from "@/lib/agendamento-mensagem/envio";

import type { LinhaDoOrcamento, PortasDoOrcamento, TesteDeMechas } from "./orcamento-de-mechas";
import { JANELA_DAS_ORDENS_MS } from "./ordens-do-gerente";
import { fetchFreshaJson } from "./sync-catalogo";
import { lido, whatsappDaGerencia } from "./whatsapp-da-gerencia";

/** O mundo real da cobrança de orçamentos: agenda da Fresha, banco e WhatsApp. */
const COLUNAS = "id, cliente_id, dia, status, orcamento, rodada, visto_ate, perguntas";

/** A última rodada em que a agenda foi lida. Reiniciar o app só faz ler de novo: a linha é única por cliente e dia. */
let ultimaColheita = "";

export function portasDoOrcamento(admin: SupabaseClient, organizationId: string, telefoneDaEquipe: string): PortasDoOrcamento {
  const tabela = () => admin.from("orcamentos_de_mechas");
  const { canal, enviar, mensagens, avisoDepoisDe } = whatsappDaGerencia(admin, organizationId, telefoneDaEquipe);

  const portas: PortasDoOrcamento = {
    agora: () => new Date(),
    canalPronto: async (numero) => Boolean(await canal(numero)),
    testes: async (desde) => {
      const base = (process.env.FRESHA_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
      const r = await fetchFreshaJson<TesteDeMechas[]>(`${base}/testes-de-mechas?desde=${desde}`, (process.env.FRESHA_API_KEY ?? "").trim());
      if (!r.ok) throw new Error(`a agenda da Fresha não respondeu (${r.status})`);
      return r.data;
    },
    jaColheu: (rodada) => ultimaColheita === rodada,
    colheu: (rodada) => void (ultimaColheita = rodada),
    abertas: async () =>
      (lido(
        await tabela()
          .select(COLUNAS)
          .eq("organization_id", organizationId)
          .in("status", ["pendente", "a_confirmar", "enviando"])
          .order("dia")
          .order("created_at")
          .limit(200),
      ) ?? []) as unknown as LinhaDoOrcamento[],
    criar: async (novas) => {
      lido(
        await tabela().upsert(
          novas.map((n) => ({ ...n, organization_id: organizationId })),
          { onConflict: "organization_id,dia,cliente_id", ignoreDuplicates: true },
        ),
      );
    },
    gravar: async (linha, campos) => {
      const mudadas = lido(
        await tabela()
          .update({ ...campos, mudou_em: new Date().toISOString() })
          .eq("organization_id", organizationId)
          .eq("id", linha.id)
          .eq("status", linha.status)
          .select("id"),
      );
      // Outra rodada mudou a linha: parar aqui é o que impede dois orçamentos para a mesma cliente.
      if (mudadas?.length !== 1) throw new Error("a linha do orçamento mudou durante a rodada");
      Object.assign(linha, campos);
    },
    mensagens: async (depoisDe) => {
      const todas = await mensagens(depoisDe);
      if (todas.length === 0) return [];
      const vistas = new Map(
        (lido(
          await admin
            .from("ordens_do_gerente")
            .select("mensagem_id, tipo")
            .eq("organization_id", organizationId)
            .in("mensagem_id", todas.map((m) => m.id)),
        ) ?? []).map((o) => [o.mensagem_id as string, o.tipo as string]),
      );
      // O mesmo número manda ordens sobre a agenda. Só é do orçamento o que a rotina das ordens já leu e deixou passar.
      return todas.filter((m) => (vistas.has(m.id) ? vistas.get(m.id) === "ignorada" : Date.now() - Date.parse(m.em) > JANELA_DAS_ORDENS_MS));
    },
    avisoDepoisDe,
    idPara: (linha, chave) => idDaOcorrencia(linha.id, chave),
    falarComEquipe: async (id, texto) => (await enviar(id, "shirley", telefoneDaEquipe, null, texto)).ok,
    falarComCliente: async (linha, teste, texto) => {
      const r = await enviar(idDaOcorrencia(linha.id, "orcamento"), teste.numero, teste.telefone ?? "", teste.nome || null, texto);
      if (!r.ok) return r;
      lido(
        await tabela()
          .update({ contact_id: r.conversa.contact_id, conversation_id: r.conversa.conversation_id })
          .eq("organization_id", organizationId)
          .eq("id", linha.id),
      );
      return { ok: true };
    },
    avisarCentral: async (titulo, corpo) => {
      lido(
        await admin
          .from("agent_inbox_items")
          .insert({ organization_id: organizationId, kind: "other", severity: "warn", title: titulo, body: corpo }),
      );
    },
  };
  return portas;
}
