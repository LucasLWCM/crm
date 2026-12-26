/**
 * A agenda do salão (`fresha_api/`) sobe no mesmo compose do CRM, na rede interna, sem HTTPS. A
 * trava anti-SSRF do servidor MCP externo recusa endereço interno, e deve continuar recusando.
 *
 * Esta é a única exceção, e é por endereço EXATO: quem cadastra só consegue apontar para a agenda,
 * nunca para o Redis, o serviço do WhatsApp ou outra porta. O destino real vem do ambiente
 * (`FRESHA_API_BASE_URL`), e não do banco. Por isso o mesmo cadastro serve no computador
 * (127.0.0.1:8000) e no servidor (fresha-api:8000), que usam o mesmo Supabase.
 */
export const ENDPOINT_DA_AGENDA = "http://fresha-api:8000/mcp";

/** Horas escritas pela equipe na conversa (`lib/fresha/horas-da-equipe.ts`). Só vai para a agenda. */
export const CABECALHO_HORAS_DA_EQUIPE = "X-Deskcomm-Horas-Da-Equipe";

/** `salao` no WhatsApp do salão (`lib/fresha/numero-do-salao.ts`). Ausente = só a agenda da Shirley. */
export const CABECALHO_AGENDA = "X-Deskcomm-Agenda";

export function ehAgendaDoSalao(endereco: string): boolean {
  return endereco.trim() === ENDPOINT_DA_AGENDA;
}

/** `fetch` que só fala com a agenda. Não segue redirect: ele levaria a chave para outro lugar. */
export async function fetchDaAgenda(entrada: string | URL, init?: RequestInit): Promise<Response> {
  if (!ehAgendaDoSalao(String(entrada))) throw new Error("endereço fora da agenda do salão");
  const base = (process.env.FRESHA_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
  if (!base) throw new Error("FRESHA_API_BASE_URL não configurada");
  return fetch(`${base}/mcp`, { ...init, redirect: "manual" });
}
