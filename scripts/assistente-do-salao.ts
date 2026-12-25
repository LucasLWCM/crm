/**
 * Assistente do WhatsApp do salão (Shirley, Maju e Ana). Copia a versão publicada no número da Shirley,
 * troca o texto (`lib/fresha/assistente-do-salao.ts`) e grava em um agente próprio. Nada da Shirley muda.
 *
 *   pnpm exec tsx --env-file=.env.local scripts/assistente-do-salao.ts              (só o rascunho)
 *   ... --ver                                     (mostra o texto e não grava nada)
 *   ... --marcar-numero=1234                      (final do WhatsApp do salão já conectado: marca como do salão)
 *   ... --publicar --testar-com=+5567999990000    (atende só estes números)
 */
import { randomUUID } from "node:crypto";

import { publishAgentVersion } from "@/lib/ai/agents/publish";
import { aiAccessUpdateSchema, lerModoDeAcessoDaIa } from "@/lib/ai/elegibilidade/pre-go-live";
import { audit } from "@/lib/audit";
import { NOME_DA_ASSISTENTE_DO_SALAO, promptDoSalao } from "@/lib/fresha/assistente-do-salao";
import { MARCA_DO_SALAO, numeroDoCanal } from "@/lib/fresha/numero-do-salao";
import { createAdminClient } from "@/lib/supabase/admin";

const opcao = (nome: string) => process.argv.find((a) => a.startsWith(`--${nome}=`))?.slice(nome.length + 3);

function lido<T>(r: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (r.error) throw new Error(r.error.message);
  if (r.data === null || r.data === undefined) throw new Error("O banco não devolveu nada.");
  return r.data;
}

async function main() {
  const orgId = process.env.FRESHA_SYNC_ORG_ID?.trim();
  if (!orgId) throw new Error("FRESHA_SYNC_ORG_ID ausente — rode com --env-file=.env.local");
  const admin = createAdminClient();

  const daShirley = lido(
    await admin.from("ai_agents").select("*").eq("organization_id", orgId).eq("channel", "whatsapp").eq("is_default", true).is("archived_at", null).single(),
  );
  if (!daShirley.published_version_id) throw new Error("A assistente da Shirley não está publicada.");
  const base = lido(
    await admin.from("ai_agent_versions").select("*").eq("organization_id", orgId).eq("id", daShirley.published_version_id).single(),
  );
  const system_prompt = promptDoSalao(base.system_prompt);
  if (process.argv.includes("--ver")) {
    console.info(system_prompt);
    return;
  }

  const canais = lido(
    await admin.from("channel_sessions").select("id, status, phone_number, metadata").eq("organization_id", orgId).is("archived_at", null),
  );
  const final = opcao("marcar-numero");
  if (final) {
    const achados = canais.filter((c) => c.phone_number?.endsWith(final));
    const canal = achados[0];
    if (final.length < 4 || achados.length !== 1 || !canal) throw new Error(`Preciso de um único número com esse final; achei ${achados.length}.`);
    if (canal.id === base.channel_session_id) throw new Error("Esse é o número da Shirley.");
    lido(
      await admin
        .from("channel_sessions")
        .update({ display_name: "Atemporal", metadata: { ...((canal.metadata as Record<string, unknown> | null) ?? {}), ...MARCA_DO_SALAO } })
        .eq("organization_id", orgId)
        .eq("id", canal.id)
        .select("id")
        .single(),
    );
    console.info("Número marcado como o do salão.");
  }

  const doSalao = await admin
    .from("ai_agents")
    .select("id")
    .eq("organization_id", orgId)
    .eq("name", NOME_DA_ASSISTENTE_DO_SALAO)
    .is("archived_at", null)
    .maybeSingle();
  if (doSalao.error) throw new Error(doSalao.error.message);
  const agentId = doSalao.data?.id ?? randomUUID();
  const comum = {
    description: "Assistente do WhatsApp do salão: agendas da Shirley, da Maju e da Ana.",
    model: daShirley.model,
    system_prompt,
    config: daShirley.config,
  };
  lido(
    doSalao.data
      ? await admin.from("ai_agents").update(comum).eq("organization_id", orgId).eq("id", agentId).select("id").single()
      : await admin
          .from("ai_agents")
          .insert({
            ...comum,
            id: agentId,
            organization_id: orgId,
            name: NOME_DA_ASSISTENTE_DO_SALAO,
            kind: daShirley.kind,
            channel: "whatsapp",
            priority: 0,
            is_active: true,
            is_default: false,
            created_by: daShirley.created_by,
          })
          .select("id")
          .single(),
  );

  const publicar = process.argv.includes("--publicar");
  let canalId: string | null = null;
  if (publicar) {
    const marcados = canais.filter((c) => numeroDoCanal(c.metadata) === "salao" && c.status === "WORKING");
    if (marcados.length !== 1) throw new Error(`Preciso de exatamente um WhatsApp do salão conectado e marcado; achei ${marcados.length}.`);
    canalId = marcados[0]!.id;
  }

  // Tudo da versão da Shirley, menos a identidade e a situação dela.
  const {
    id: _id, version_number: _n, status: _s, published_at: _p, superseded_at: _x, created_at: _c, agent_id: _a, channel_session_id: _ch, ...resto
  } = base;
  const versoes = lido(
    await admin.from("ai_agent_versions").select("id, version_number, status").eq("organization_id", orgId).eq("agent_id", agentId).order("version_number", { ascending: false }),
  );
  const rascunho = versoes.find((v) => v.status === "draft");
  const versionId = rascunho?.id ?? randomUUID();
  const conteudo = { ...resto, system_prompt, channel_session_id: canalId };
  lido(
    rascunho
      ? await admin.from("ai_agent_versions").update(conteudo).eq("organization_id", orgId).eq("id", versionId).select("id").single()
      : await admin
          .from("ai_agent_versions")
          .insert({ ...conteudo, id: versionId, agent_id: agentId, version_number: (versoes[0]?.version_number ?? 0) + 1, status: "draft" })
          .select("id")
          .single(),
  );
  console.info(`Rascunho da ${NOME_DA_ASSISTENTE_DO_SALAO} gravado (${system_prompt.length} letras).`);
  if (!canalId) return;

  const numeros = opcao("testar-com")?.split(",");
  if (numeros) {
    const acesso = aiAccessUpdateSchema.parse({ mode: "pre_go_live", test_phone_numbers: numeros });
    const { data, error } = await admin.rpc("fn_configurar_pre_go_live_canal", {
      p_org: orgId, p_canal: canalId, p_modo: acesso.mode, p_numeros: acesso.test_phone_numbers,
    });
    if (error || data !== 1) throw new Error(`Não gravei os números de teste: ${error?.message ?? "canal não encontrado"}`);
  }
  const canal = lido(await admin.from("channel_sessions").select("metadata").eq("organization_id", orgId).eq("id", canalId).single());
  if (lerModoDeAcessoDaIa(canal.metadata) !== "pre_go_live" && !process.argv.includes("--canal-aberto")) {
    throw new Error("O canal está aberto a todos. Use --testar-com para limitar ou --canal-aberto para manter assim.");
  }
  const horario = await admin
    .from("channel_knobs")
    .upsert({ organization_id: orgId, channel_session_id: canalId, resposta_start_hour: 0, resposta_end_hour: 24 }, { onConflict: "organization_id,channel_session_id" });
  if (horario.error) throw new Error(`Não gravei o horário de resposta: ${horario.error.message}`);

  const r = await publishAgentVersion(admin, { orgId, agentId, versionId });
  if (!r.ok) throw new Error(`Não publiquei: ${r.message}`);
  const evento = await admin.from("event_log").insert({
    organization_id: orgId,
    event_type: "ai_agent.published",
    entity_kind: "ai_agent",
    payload: { agent_id: r.agent_id, version_id: r.version_id, previous_version_id: r.previous_version_id, published_at: r.published_at },
  });
  if (evento.error) throw new Error(`Publiquei, mas não registrei o evento: ${evento.error.message}`);
  await audit({
    action: "ai_agent.published",
    organizationId: orgId,
    resourceType: "ai_agent",
    resourceId: agentId,
    metadata: { version_id: r.version_id, previous_version_id: r.previous_version_id },
  });
  console.info("Publicada no WhatsApp do salão.");
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
