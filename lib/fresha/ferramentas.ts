import { mesclarEscritaLiberada, lerEscritaLiberada, CONEXAO_COMPARTILHADA } from "@/lib/mcp/servidor-externo/escrita-liberada";
import { ENDPOINT_DA_AGENDA } from "@/lib/mcp/servidor-externo/agenda-do-salao";
import { toolIdRemoto } from "@/lib/mcp/servidor-externo/ids";
import { mesclarServidorMcpExterno } from "@/lib/mcp/servidor-externo/registro";
import { cifrarChaveMcpExterno } from "@/lib/mcp/servidor-externo/segredo";
import { createAdminClient } from "@/lib/supabase/admin";

const LEITURAS = [
  "fresha_listar_servicos",
  "fresha_ver_horarios_livres",
  "fresha_salao_aberto",
  "fresha_buscar_cliente",
  "fresha_meus_agendamentos",
] as const;
const ESCRITAS = [
  "fresha_criar_cliente",
  "fresha_agendar",
  "fresha_remarcar",
  "fresha_confirmar_ou_cancelar",
  "fresha_lista_espera",
] as const;

/** O que o agente do salão pode usar da agenda (`fresha_api/`). */
export const FERRAMENTAS_DA_AGENDA = [
  ...LEITURAS.map((n) => toolIdRemoto(n, "leitura")),
  ...ESCRITAS.map((n) => toolIdRemoto(n, "escrita")),
];

/**
 * Cadastra a agenda como servidor MCP da organização.
 *
 * `liberarEscrita`: true deixa a IA marcar, remarcar e cancelar de verdade; false tira essa
 * permissão; ausente mantém como está.
 */
export async function ligarAgendaDoSalao(organizationId: string, liberarEscrita?: boolean): Promise<string[]> {
  const chave = process.env.FRESHA_API_KEY?.trim();
  if (!chave) throw new Error("FRESHA_API_KEY não configurada");
  const admin = createAdminClient();
  const { data, error } = await admin.from("organizations").select("settings").eq("id", organizationId).single();
  if (error) throw new Error(`Erro ao ler a organização: ${error.message}`);

  let settings = mesclarServidorMcpExterno(data.settings, { endpoint: ENDPOINT_DA_AGENDA, chave });
  if (liberarEscrita !== undefined) {
    settings = mesclarEscritaLiberada(settings, {
      conexoes: {
        ...lerEscritaLiberada(settings).conexoes,
        [CONEXAO_COMPARTILHADA]: liberarEscrita ? [...ESCRITAS] : [],
      },
    });
  }
  const { error: erroGravar } = await admin
    .from("organizations")
    .update({ settings, ...cifrarChaveMcpExterno(chave) } as never)
    .eq("id", organizationId);
  if (erroGravar) throw new Error(`Erro ao cadastrar a agenda: ${erroGravar.message}`);
  return [...(lerEscritaLiberada(settings).conexoes[CONEXAO_COMPARTILHADA] ?? [])];
}
