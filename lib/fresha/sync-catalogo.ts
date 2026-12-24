/**
 * Sincronização diária do catálogo de serviços, procedimentos e preços da Fresha
 * para a Base de Conhecimento (RAG) do Auto AI CRM (Atemporal Salon).
 *
 * - Fonte única: GET /profissionais e GET /servicos na fresha_api (X-API-Key).
 * - Destino no CRM: fonte de conhecimento fixa
 *   "Catálogo de Serviços e Preços (Fresha)" em `ai_knowledge_sources`
 *   (documento `.md` no bucket `ai-policy`) + evento `knowledge_source.updated`
 *   para o indexador RAG reprocessar automaticamente.
 * - Segurança operacional: se os cookies da Fresha expirarem (503) ou a lista
 *   vier vazia, NUNCA apaga o catálogo anterior — apenas registra o erro em
 *   `organizations.settings.fresha_sync`.
 */

import { randomUUID } from "node:crypto";
import { BUCKET_DE_CONHECIMENTO } from "@/lib/ai/rag/ingest/documento";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const NOME_FONTE_FRESHA = "Catálogo de Serviços e Preços (Fresha)";
const TIMEOUT_MS = 20_000;

export interface FreshaStaff {
  id: string;
  firstName?: string;
  lastName?: string;
  fullName: string;
  email?: string | null;
}

export interface FreshaPricingLevel {
  id: string;
  name?: string | null;
  durationSeconds?: number | null;
  price?: string | number | null;
  priceType?: string | null;
}

export interface FreshaService {
  id: string;
  name: string;
  categoryId?: string | null;
  categoryName?: string | null;
  employeeIds?: string[] | null;
  pricingLevels?: FreshaPricingLevel[] | null;
}

export interface FreshaSyncStatus {
  status: "ok" | "sessao_fresha_expirada" | "nao_configurado" | "erro";
  ultima_sincronizacao: string;
  ultima_bem_sucedida?: string | null;
  total_servicos?: number;
  total_niveis_preco?: number;
  total_profissionais?: number;
  knowledge_source_id?: string | null;
  erro?: string | null;
}

export interface ResultadoSyncFresha {
  ok: boolean;
  status: FreshaSyncStatus["status"];
  organization_id: string;
  knowledge_source_id?: string | null;
  total_servicos?: number;
  total_niveis_preco?: number;
  total_profissionais?: number;
  atualizado_em: string;
  erro?: string;
}

function formatarPrecoBrl(price: string | number | null | undefined, priceType: string | null | undefined): string {
  const num = typeof price === "number" ? price : Number(String(price ?? "").replace(",", "."));
  const tipo = (priceType ?? "").toUpperCase();

  if (tipo === "FREE" || !Number.isFinite(num) || num <= 0) {
    return "Sob avaliação / Gratuito";
  }

  const valor = num.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  if (tipo === "STARTS_AT" || tipo === "FROM") {
    return `a partir de ${valor}`;
  }
  return valor;
}

function formatarDuracao(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return "Duração sob consulta";
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const rem = mins % 60;
  if (rem === 0) return `${h}h (${mins} min)`;
  return `${h}h${String(rem).padStart(2, "0")} (${mins} min)`;
}

function formatarDataHoraLocal(agora: Date): string {
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Campo_Grande",
      dateStyle: "short",
      timeStyle: "short",
    }).format(agora);
  } catch {
    return agora.toISOString();
  }
}

export function gerarMarkdownCatalogoFresha(
  servicos: FreshaService[],
  profissionais: FreshaStaff[],
  agora: Date = new Date(),
): string {
  const mapaProf = new Map<string, string>();
  for (const p of profissionais) {
    mapaProf.set(String(p.id), p.fullName.trim() || String(p.id));
  }

  // Agrupar serviços por categoria
  const porCategoria = new Map<string, FreshaService[]>();
  for (const s of servicos) {
    const cat = (s.categoryName ?? "").trim() || "Outros Serviços";
    const lista = porCategoria.get(cat) ?? [];
    lista.push(s);
    porCategoria.set(cat, lista);
  }

  const categoriasOrdenadas = [...porCategoria.keys()].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const linhas: string[] = [
    "# Catálogo Atualizado de Serviços, Procedimentos e Preços — Atemporal Salon",
    "",
    `> **Fonte oficial:** Fresha (sincronização automática diária)`,
    `> **Última atualização:** ${formatarDataHoraLocal(agora)} (fuso America/Campo_Grande)`,
    `> **Resumo:** ${servicos.length} procedimentos ativos · ${profissionais.length} profissionais`,
    "",
    "Use sempre os valores e durações abaixo como referência oficial do salão. Quando um procedimento estiver marcado como **a partir de R$ ...**, informe à cliente que o valor inicial é aquele e que o valor exato depende de avaliação do cabelo.",
    "",
  ];

  for (const cat of categoriasOrdenadas) {
    linhas.push(`## ${cat}`);
    linhas.push("");
    const lista = (porCategoria.get(cat) ?? []).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    for (const s of lista) {
      const nomeServico = s.name.trim();
      const profs = (s.employeeIds ?? [])
        .map((id) => mapaProf.get(String(id)))
        .filter((n): n is string => Boolean(n));
      const profsTexto = profs.length > 0 ? profs.join(", ") : "Equipe Atemporal Salon";

      const niveis = s.pricingLevels ?? [];
      if (niveis.length <= 1) {
        const pl = niveis[0];
        const preco = formatarPrecoBrl(pl?.price, pl?.priceType);
        const duracao = formatarDuracao(pl?.durationSeconds);
        const nivelId = pl?.id ? ` \`nivel_preco_id=${pl.id}\`` : "";
        linhas.push(`### ${nomeServico}`);
        linhas.push(`- **Preço:** ${preco}`);
        linhas.push(`- **Duração reservada:** ${duracao}`);
        linhas.push(`- **Profissionais:** ${profsTexto}`);
        if (nivelId) linhas.push(`- **Referência Fresha:**${nivelId}`);
        linhas.push("");
      } else {
        linhas.push(`### ${nomeServico}`);
        linhas.push(`- **Profissionais:** ${profsTexto}`);
        for (const pl of niveis) {
          const rotulo = pl.name?.trim() ? pl.name.trim() : "Padrão";
          const preco = formatarPrecoBrl(pl.price, pl.priceType);
          const duracao = formatarDuracao(pl.durationSeconds);
          linhas.push(`  - **${rotulo}:** ${preco} · ${duracao} (\`nivel_preco_id=${pl.id}\`)`);
        }
        linhas.push("");
      }
    }
  }

  linhas.push("## Profissionais Ativos (Referência Fresha)");
  linhas.push("");
  for (const p of [...profissionais].sort((a, b) => a.fullName.localeCompare(b.fullName, "pt-BR"))) {
    linhas.push(`- **${p.fullName.trim()}** — \`profissional_id=${p.id}\``);
  }
  linhas.push("");

  return linhas.join("\n");
}

export async function fetchFreshaJson<T>(url: string, apiKey: string): Promise<{ ok: true; data: T } | { ok: false; status: number; erro: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        "X-API-Key": apiKey,
        Accept: "application/json",
      },
      signal: controller.signal,
      cache: "no-store",
    });
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, status: res.status, erro: text.slice(0, 400) || `HTTP ${res.status}` };
    }
    return { ok: true, data: JSON.parse(text) as T };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      erro: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function gravarStatusNaOrganizacao(
  organizationId: string,
  status: FreshaSyncStatus,
): Promise<void> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle();

  const settingsAtuais =
    data?.settings && typeof data.settings === "object" && !Array.isArray(data.settings)
      ? (data.settings as Record<string, unknown>)
      : {};

  const anterior =
    settingsAtuais.fresha_sync && typeof settingsAtuais.fresha_sync === "object"
      ? (settingsAtuais.fresha_sync as Record<string, unknown>)
      : {};

  const novoStatus: FreshaSyncStatus = {
    ...status,
    ultima_bem_sucedida:
      status.status === "ok"
        ? status.ultima_sincronizacao
        : ((anterior.ultima_bem_sucedida as string | null | undefined) ?? null),
  };

  await admin
    .from("organizations")
    .update({
      settings: {
        ...settingsAtuais,
        fresha_sync: novoStatus,
      },
    } as never)
    .eq("id", organizationId);
}

export async function resolverOrganizacaoPadraoFresha(): Promise<string | null> {
  const envOrg = process.env.FRESHA_SYNC_ORG_ID?.trim();
  if (envOrg) return envOrg;

  const admin = createAdminClient();
  const { data } = await admin
    .from("organizations")
    .select("id")
    .eq("status", "active")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  return (data as { id?: string } | null)?.id ?? null;
}

export async function sincronizarCatalogoFresha(organizationId: string): Promise<ResultadoSyncFresha> {
  const agora = new Date();
  const agoraIso = agora.toISOString();
  const baseUrl = (process.env.FRESHA_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
  const apiKey = (process.env.FRESHA_API_KEY ?? "").trim();

  if (!baseUrl || !apiKey) {
    const erro = "FRESHA_API_BASE_URL ou FRESHA_API_KEY não configurados no ambiente.";
    await gravarStatusNaOrganizacao(organizationId, {
      status: "nao_configurado",
      ultima_sincronizacao: agoraIso,
      erro,
    });
    return { ok: false, status: "nao_configurado", organization_id: organizationId, atualizado_em: agoraIso, erro };
  }

  // 1. Buscar profissionais e serviços ao vivo na fresha_api
  const [profRes, servRes] = await Promise.all([
    fetchFreshaJson<FreshaStaff[]>(`${baseUrl}/profissionais`, apiKey),
    fetchFreshaJson<FreshaService[]>(`${baseUrl}/servicos`, apiKey),
  ]);

  for (const r of [profRes, servRes]) {
    if (!r.ok) {
      const expirou = r.status === 503 || r.erro.includes("sessao_fresha_expirada");
      const st: FreshaSyncStatus["status"] = expirou ? "sessao_fresha_expirada" : "erro";
      const erro = expirou
        ? "Cookies da Fresha expiraram (503). Renove FRESHA_PARTNERS_SESSION e FRESHA_FHSID em fresha_api/.env."
        : `Falha ao consultar fresha_api (${r.status}): ${r.erro}`;
      logger.warn("[fresha-sync] falha na consulta", { organizationId, status: st, erro });
      await gravarStatusNaOrganizacao(organizationId, {
        status: st,
        ultima_sincronizacao: agoraIso,
        erro,
      });
      return { ok: false, status: st, organization_id: organizationId, atualizado_em: agoraIso, erro };
    }
  }

  const profissionais = (profRes as { ok: true; data: FreshaStaff[] }).data;
  const servicos = (servRes as { ok: true; data: FreshaService[] }).data;

  // Piso de sanidade: nunca substituir catálogo real por lista vazia
  if (!Array.isArray(servicos) || servicos.length === 0) {
    const erro = "Fresha retornou 0 serviços — abortando atualização para preservar catálogo anterior.";
    logger.warn("[fresha-sync] lista vazia", { organizationId });
    await gravarStatusNaOrganizacao(organizationId, {
      status: "erro",
      ultima_sincronizacao: agoraIso,
      erro,
    });
    return { ok: false, status: "erro", organization_id: organizationId, atualizado_em: agoraIso, erro };
  }

  const totalNiveis = servicos.reduce((acc, s) => acc + (s.pricingLevels?.length ?? 0), 0);
  const markdown = gerarMarkdownCatalogoFresha(servicos, profissionais, agora);

  const admin = createAdminClient();

  // Resolver ou pré-gerar UUID da fonte para manter caminho canônico `<orgId>/<uuid>.md`
  // exigido por `caminhoDaOrganizacao` no indexador RAG.
  const { data: existente } = await admin
    .from("ai_knowledge_sources")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("name", NOME_FONTE_FRESHA)
    .maybeSingle();

  const existeId = (existente as { id?: string } | null)?.id ?? null;
  const ksId = existeId ?? randomUUID();
  const blobPath = `${organizationId}/${ksId}.md`;

  // 2. Subir/sobrescrever o documento Markdown no bucket do Conhecimento (RAG)
  const { error: upErr } = await admin.storage
    .from(BUCKET_DE_CONHECIMENTO)
    .upload(blobPath, Buffer.from(markdown, "utf8"), {
      contentType: "text/markdown; charset=utf-8",
      upsert: true,
    });

  if (upErr) {
    const erro = `Falha ao salvar catálogo no Storage (${BUCKET_DE_CONHECIMENTO}): ${upErr.message}`;
    logger.error("[fresha-sync] upload falhou", { organizationId, erro });
    await gravarStatusNaOrganizacao(organizationId, {
      status: "erro",
      ultima_sincronizacao: agoraIso,
      erro,
    });
    return { ok: false, status: "erro", organization_id: organizationId, atualizado_em: agoraIso, erro };
  }

  // 3. Upsert da fonte fixa em ai_knowledge_sources (sem duplicar)
  const metadata = {
    blob_path: blobPath,
    ext: "md",
    origem: "fresha_sync",
    total_servicos: servicos.length,
    total_niveis_preco: totalNiveis,
    total_profissionais: profissionais.length,
    sincronizado_em: agoraIso,
  };

  if (existeId) {
    const { error: updErr } = await admin
      .from("ai_knowledge_sources")
      .update({
        source_type: "documento",
        status: "ready",
        is_active: true,
        source_metadata: metadata,
        ingested_at: agoraIso,
        updated_at: agoraIso,
      } as never)
      .eq("id", ksId)
      .eq("organization_id", organizationId);
    if (updErr) {
      const erro = `Falha ao atualizar ai_knowledge_sources: ${updErr.message}`;
      await gravarStatusNaOrganizacao(organizationId, { status: "erro", ultima_sincronizacao: agoraIso, erro });
      return { ok: false, status: "erro", organization_id: organizationId, atualizado_em: agoraIso, erro };
    }
  } else {
    const { error: insErr } = await admin
      .from("ai_knowledge_sources")
      .insert({
        id: ksId,
        organization_id: organizationId,
        agent_id: null,
        source_type: "documento",
        name: NOME_FONTE_FRESHA,
        status: "ready",
        is_active: true,
        source_metadata: metadata,
        ingested_at: agoraIso,
      } as never);
    if (insErr) {
      const erro = `Falha ao criar fonte em ai_knowledge_sources: ${insErr.message}`;
      await gravarStatusNaOrganizacao(organizationId, { status: "erro", ultima_sincronizacao: agoraIso, erro });
      return { ok: false, status: "erro", organization_id: organizationId, atualizado_em: agoraIso, erro };
    }
  }

  // 4. Emitir evento para o RAG re-indexar o conteúdo atualizado
  const { error: emitErr } = await admin.rpc("emit_event" as never, {
    p_event_type: "knowledge_source.updated",
    p_entity_kind: "ai_knowledge_source",
    p_entity_id: ksId,
    p_payload: {
      knowledge_source_id: ksId,
      agent_id: null,
      source_type: "documento",
      origem: "fresha_sync",
    },
    p_organization_id: organizationId,
  } as never);

  if (emitErr) {
    logger.warn("[fresha-sync] emit_event falhou (não bloqueia)", { organizationId, erro: emitErr.message });
  }

  // 5. Registrar status de sucesso na organização
  await gravarStatusNaOrganizacao(organizationId, {
    status: "ok",
    ultima_sincronizacao: agoraIso,
    total_servicos: servicos.length,
    total_niveis_preco: totalNiveis,
    total_profissionais: profissionais.length,
    knowledge_source_id: ksId,
    erro: null,
  });

  logger.info("[fresha-sync] catálogo sincronizado com sucesso", {
    organizationId,
    knowledge_source_id: ksId,
    servicos: servicos.length,
    profissionais: profissionais.length,
  });

  return {
    ok: true,
    status: "ok",
    organization_id: organizationId,
    knowledge_source_id: ksId,
    total_servicos: servicos.length,
    total_niveis_preco: totalNiveis,
    total_profissionais: profissionais.length,
    atualizado_em: agoraIso,
  };
}
