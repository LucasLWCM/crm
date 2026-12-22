/**
 * Dispara a sincronização de serviços, procedimentos e preços da Fresha
 * para a Base de Conhecimento (RAG) do Auto AI CRM.
 *
 * Uso: pnpm fresha:sync
 */
import {
  resolverOrganizacaoPadraoFresha,
  sincronizarCatalogoFresha,
} from "@/lib/fresha/sync-catalogo";

async function main() {
  const orgId = await resolverOrganizacaoPadraoFresha();
  if (!orgId) {
    console.error("[fresha:sync] Nenhuma organização ativa encontrada.");
    process.exit(1);
  }
  const res = await sincronizarCatalogoFresha(orgId);
  console.log(JSON.stringify(res, null, 2));
  if (!res.ok) process.exit(1);
}

void main();
