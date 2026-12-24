/**
 * Relógio local dos crons HTTP. Em prod o crontab da VPS chama as mesmas
 * rotas; o Next em `pnpm dev` não chama sozinho.
 *
 * Não mexe em produção: só faz POST em NEXT_PUBLIC_APP_URL (default
 * localhost:3000). O risco é o *banco*: se .env.local aponta para o mesmo
 * Supabase da VPS, este loop compete com o cron de lá.
 *
 * Uso (app já no ar):
 *   pnpm dev:crons
 */
const INTERVAL_MS = Number(process.env.DEV_CRON_INTERVAL_MS ?? "15000");

const PATHS = [
  "/api/v1/cron/event-log-drain",
  "/api/v1/cron/followup-flow-worker",
] as const;

/** De 5 em 5 minutos: consultam a Fresha ou varrem o funil inteiro. */
const SLOW_PATHS = [
  "/api/v1/cron/fresha-funil",
  "/api/v1/cron/lead-time-triggers",
  "/api/v1/cron/handoff-devolucao",
] as const;
const DAILY_PATHS = ["/api/v1/cron/fresha-sync"] as const;
const FIVE_MIN_MS = 5 * 60 * 1000;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

function requiredEnv(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) {
    throw new Error(`${name} ausente — rode com --env-file=.env.local`);
  }
  return v;
}

function supabaseHost(): string {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").host || "(sem URL)";
  } catch {
    return "(URL inválida)";
  }
}

/** Em `dev:tudo` este relógio nasce junto com o CRM, que leva alguns segundos para responder. */
async function esperarCrm(base: string): Promise<void> {
  for (let i = 0; i < 90; i++) {
    try {
      await fetch(base, { redirect: "manual" });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  throw new Error(`o CRM não respondeu em ${base}`);
}

async function tick(base: string, secret: string, paths: readonly string[] = PATHS): Promise<void> {
  for (const path of paths) {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}` },
    });
    const body = await res.text();
    const snippet = body.length > 240 ? `${body.slice(0, 240)}…` : body;
    console.info(`[dev-crons] ${path} → ${res.status} ${snippet}`);
  }
}

async function main(): Promise<void> {
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  const secret = process.env.INTERNAL_CRON_SECRET?.trim() || requiredEnv("INTERNAL_SECRET");

  console.info("[dev-crons] alvo HTTP", base);
  console.info("[dev-crons] banco (Supabase)", supabaseHost());
  console.info(
    "[dev-crons] se esse host for o da VPS, pare — o drain local disputa event_log/job_queue com produção",
  );
  console.info(`[dev-crons] intervalo ${INTERVAL_MS}ms (e sync diário Fresha a cada 24h) — Ctrl+C encerra`);

  await esperarCrm(base);
  for (const paths of [PATHS, SLOW_PATHS, DAILY_PATHS]) {
    await tick(base, secret, paths).catch((err: unknown) => {
      console.error("[dev-crons] primeira rodada falhou", err instanceof Error ? err.message : err);
    });
  }
  setInterval(() => {
    void tick(base, secret, PATHS).catch((err: unknown) => {
      console.error("[dev-crons] tick falhou", err instanceof Error ? err.message : err);
    });
  }, INTERVAL_MS);
  setInterval(() => {
    void tick(base, secret, SLOW_PATHS).catch((err: unknown) => {
      console.error("[dev-crons] tick de 5 min falhou", err instanceof Error ? err.message : err);
    });
  }, FIVE_MIN_MS);
  setInterval(() => {
    void tick(base, secret, DAILY_PATHS).catch((err: unknown) => {
      console.error("[dev-crons] daily tick falhou", err instanceof Error ? err.message : err);
    });
  }, ONE_DAY_MS);
}

void main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
