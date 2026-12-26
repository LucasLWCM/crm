import type { SupabaseClient } from "@supabase/supabase-js";
import { after } from "next/server";

import { audit } from "@/lib/audit";
import { retomarPausasVencidas } from "@/lib/escalacao/retomada-da-pausa";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export interface MudancaDaIa {
  organizationId: string;
  /** Já conferidos por quem chama: são desta organização e têm assistente. */
  canais: string[];
  ligada: boolean;
  requestId: string;
  /** `null` = a gerência pediu pelo WhatsApp. */
  usuario: string | null;
}

/**
 * Liga ou desliga a assistente, pelo botão do CRM ou pelo WhatsApp da gerência. Ao religar, a retomada das
 * conversas começa depois da resposta. Só roda dentro de uma requisição.
 */
export async function mudarIa(admin: SupabaseClient, m: MudancaDaIa): Promise<{ mudou: boolean; conversas: number }> {
  const total = { mudou: false, conversas: 0 };
  for (const canal of m.canais) {
    const { data, error } = await admin.rpc("fn_definir_ia_do_canal", { p_org: m.organizationId, p_canal: canal, p_ligada: m.ligada });
    if (error) throw new Error(error.message);
    const feito = data as unknown as { mudou: boolean; conversas: number };
    if (!feito.mudou) continue;
    total.mudou = true;
    total.conversas += feito.conversas;
    void audit({
      action: m.ligada ? "channel.ai_turned_on" : "channel.ai_turned_off",
      ...(m.usuario ? { actorUserId: m.usuario } : { bypassedRls: true }),
      organizationId: m.organizationId,
      resourceType: "channel_session",
      resourceId: canal,
      requestId: m.requestId,
      metadata: { conversas: feito.conversas, ...(m.usuario ? {} : { origem: "whatsapp_da_gerencia" }) },
    });
  }
  if (total.conversas > 0) {
    after(async () => {
      try {
        await retomarPausasVencidas(createAdminClient());
      } catch (err) {
        // O cron `handoff-devolucao` pega a mesma fila em até 5 minutos.
        logger.error("[assistente] retomada não começou na hora", { organization_id: m.organizationId, error: err instanceof Error ? err.message : String(err) });
      }
    });
  }
  return total;
}
