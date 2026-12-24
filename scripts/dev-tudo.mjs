/**
 * Sobe tudo no computador: WhatsApp, Redis e agenda da Fresha no Docker; CRM, worker e crons aqui.
 * Uso: pnpm dev:tudo (Ctrl+C para o CRM, o worker e os crons; os contêineres continuam no ar).
 */
import { spawn, spawnSync } from "node:child_process";
import { delimiter } from "node:path";

// O Docker Desktop nem sempre está no PATH do Windows, e o login de imagens precisa da mesma pasta.
const env = { ...process.env };
if (process.platform === "win32") {
  const chave = Object.keys(env).find((k) => k.toLowerCase() === "path") ?? "Path";
  env[chave] = `${env[chave]}${delimiter}C:\\Program Files\\Docker\\Docker\\resources\\bin`;
}

const compose = "docker compose --env-file .env.local -f docker-compose.waha.yml up -d --build";
const docker = spawnSync(compose, { stdio: "inherit", shell: true, env });
if (docker.status !== 0) {
  console.error("Os serviços do Docker não subiram. Confira se o Docker Desktop está aberto.");
  process.exit(docker.status ?? 1);
}
spawn('pnpm run "/^(dev|worker|dev:crons)$/"', { stdio: "inherit", shell: true, env }).on("exit", (c) =>
  process.exit(c ?? 0),
);
