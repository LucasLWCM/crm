import { TABELAS_CONSULTAVEIS, ehTabelaConsultavel, type TabelaConsultavel } from "@/lib/realtime/tabelas-consultaveis";

/**
 * TEMPO REAL POR CONSULTA — o lugar do `postgres_changes` em banco pequeno.
 *
 * Com uma assinatura de `postgres_changes` viva, o Supabase lê o log de replicação ~10 vezes por
 * segundo, haja mudança ou não. Medido no menor plano (24/12/2026): 17 ms por leitura, 65% de todo o
 * tempo do banco, com UMA tela aberta — e as leituras do CRM passando do tempo limite.
 *
 * Aqui há UM relógio por aba, somando todos os canais numa requisição só. Quem assina recebe o mesmo
 * formato de evento do `postgres_changes`. `DELETE` não aparece: quem o cobre é a recarga de segurança.
 */
export const INTERVALO_VISIVEL_MS = 6_000;
export const INTERVALO_OCULTO_MS = 30_000;
const TETO_DA_ESPERA_MS = 60_000;
/** Uma transação pode confirmar depois de carimbar: relê um pouco para trás e descarta o repetido. */
const SOBREPOSICAO_MS = 5_000;

export interface AssinaturaDeConsulta {
  event: "INSERT" | "UPDATE" | "DELETE" | "*";
  table: string;
  filter?: string;
  entregar: (payload: unknown) => void;
  aoMudarEstado: (saudavel: boolean) => void;
}

type Linha = Record<string, unknown>;
interface Resposta {
  ate: string;
  mudancas: { tabela: TabelaConsultavel; linha: Linha }[];
  excedeu: boolean;
}

const assinantes = new Set<AssinaturaDeConsulta>();
/** `tabela:id` → carimbo já entregue. */
const entregues = new Map<string, string>();
let cursor: string | null = null;
let relogio: ReturnType<typeof setTimeout> | null = null;
let falhas = 0;
let emVoo = false;

export function modoConsulta(): boolean {
  return typeof window !== "undefined" && window.__PUBLIC_ENV__?.TEMPO_REAL_MODO === "consulta";
}

/** Só `coluna=eq.valor`, a única forma de filtro que o produto usa. */
export function casaComFiltro(linha: Linha, filtro: string | undefined): boolean {
  const m = filtro && /^([a-z_]+)=eq\.(.+)$/.exec(filtro);
  return !m || String(linha[m[1]!]) === m[2];
}

function espera(): number {
  const base = document.visibilityState === "visible" ? INTERVALO_VISIVEL_MS : INTERVALO_OCULTO_MS;
  return Math.min(base * 2 ** Math.min(falhas, 4), TETO_DA_ESPERA_MS);
}

function agendar(ms = espera()): void {
  if (relogio) clearTimeout(relogio);
  relogio = assinantes.size > 0 ? setTimeout(() => void consultar(), ms) : null;
}

function distribuir(resposta: Resposta, desde: string): void {
  for (const { tabela, linha } of resposta.mudancas) {
    const chave = `${tabela}:${String(linha.id)}`;
    const carimbo = String(linha[TABELAS_CONSULTAVEIS[tabela]]);
    if (entregues.get(chave) === carimbo) continue;
    const nova = !entregues.has(chave) && Date.parse(String(linha.created_at)) > Date.parse(desde);
    entregues.set(chave, carimbo);
    const eventType = nova ? "INSERT" : "UPDATE";
    const payload = { schema: "public", table: tabela, eventType, commit_timestamp: carimbo, new: linha, old: { id: linha.id }, errors: null };
    for (const a of [...assinantes]) {
      if (a.table !== tabela || (a.event !== "*" && a.event !== eventType) || !casaComFiltro(linha, a.filter)) continue;
      a.entregar(payload);
    }
  }
  // Só o que ainda cabe na releitura precisa ser lembrado.
  const limite = Date.parse(resposta.ate) - 2 * SOBREPOSICAO_MS;
  for (const [chave, carimbo] of entregues) if (Date.parse(carimbo) < limite) entregues.delete(chave);
}

async function consultar(): Promise<void> {
  if (emVoo) return;
  emVoo = true;
  try {
    const tabelas = [...new Set([...assinantes].map((a) => a.table).filter(ehTabelaConsultavel))].sort();
    if (tabelas.length === 0) return;
    const desde = cursor && new Date(Date.parse(cursor) - SOBREPOSICAO_MS).toISOString();
    const busca = new URLSearchParams({ tabelas: tabelas.join(","), ...(desde ? { desde } : {}) });
    const r = await fetch(`/api/v1/tempo-real/mudancas?${busca}`, { credentials: "include" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const { data } = (await r.json()) as { data: Resposta };
    falhas = 0;
    cursor = data.ate;
    for (const a of assinantes) a.aoMudarEstado(true);
    if (!desde) return;
    if (data.excedeu) for (const a of [...assinantes]) a.entregar({ tipo: "reassinado" });
    else distribuir(data, desde);
  } catch {
    // O cursor fica onde estava: a próxima resposta traz tudo o que se perdeu aqui.
    falhas++;
    for (const a of assinantes) a.aoMudarEstado(false);
  } finally {
    emVoo = false;
    agendar();
  }
}

function aoMudarVisibilidade(): void {
  if (document.visibilityState === "visible") agendar(0);
}

export function assinarPorConsulta(a: AssinaturaDeConsulta): () => void {
  assinantes.add(a);
  if (assinantes.size === 1) {
    document.addEventListener("visibilitychange", aoMudarVisibilidade);
    agendar(0);
  }
  return () => {
    assinantes.delete(a);
    if (assinantes.size > 0) return;
    document.removeEventListener("visibilitychange", aoMudarVisibilidade);
    if (relogio) clearTimeout(relogio);
    relogio = null;
    cursor = null;
    falhas = 0;
    entregues.clear();
  };
}
