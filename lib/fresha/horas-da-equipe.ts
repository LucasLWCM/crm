/**
 * As horas que uma PESSOA da equipe escreveu nesta conversa. A agenda aceita fora do ritmo da
 * Shirley só um horário desta lista: sem ela, a cliente furaria a regra dizendo "a equipe me
 * ofereceu 14h30". O dia quem casa é a IA, lendo a conversa; a hora vem do banco.
 */
import { logger } from "@/lib/logger";
import type { createAdminClient } from "@/lib/supabase/admin";

const VALE_POR_MS = 7 * 24 * 60 * 60 * 1000;
const COM_UNIDADE = /(?<![\d/:.,])(\d{1,2})(?:\s*(?:horas?|hs|h)(?![a-zà-ú])(?:\s*(\d{2})(?!\d))?|:(\d{2})(?!\d))/gi;
const SO_NUMERO = /(?<![a-zà-ú])[aà]s\s+(\d{1,2})(?!\s*(?:[\d/:.,]\d|\d|h))/gi;

export function horasNoTexto(texto: string): string[] {
  const achadas = [...texto.matchAll(COM_UNIDADE), ...texto.matchAll(SO_NUMERO)].flatMap((m) => {
    const minuto = Number(m[2] ?? m[3] ?? 0);
    // "2h30" no salão é da tarde: ele abre às 9h.
    const hora = Number(m[1]) < 8 ? Number(m[1]) + 12 : Number(m[1]);
    return hora > 23 || minuto > 59 ? [] : [`${String(hora).padStart(2, "0")}:${String(minuto).padStart(2, "0")}`];
  });
  return [...new Set(achadas)].sort();
}

export async function horasDaEquipe(
  supabase: ReturnType<typeof createAdminClient>,
  organizationId: string,
  conversaId: string,
): Promise<string[]> {
  const { data, error } = await supabase
    .from("messages")
    .select("body")
    .eq("organization_id", organizationId)
    .eq("conversation_id", conversaId)
    .eq("direction", "outbound")
    .in("sent_via", ["user", "external_device"])
    .gte("created_at", new Date(Date.now() - VALE_POR_MS).toISOString())
    .order("created_at", { ascending: false })
    .limit(30);
  if (error) {
    logger.warn("não li os horários passados pela equipe; a agenda segue com as regras normais", { error: error.message });
    return [];
  }
  return horasNoTexto((data ?? []).map((m) => m.body ?? "").join("\n"));
}
