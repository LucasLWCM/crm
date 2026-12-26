// Liga as etiquetas numa sessão já pareada, sem QR. Uso (dentro do contêiner do WAHA):
//   node ligar.mjs <final do nome da sessão>
//
// Sem o acervo (`noweb.store`) o WAHA não guarda etiqueta nenhuma. E ligá-lo numa sessão antiga traz
// a lista VAZIA: o WAHA só recebe o que muda dali em diante. Criar uma etiqueta nesse estado usaria o
// id 1, que no celular já é outra. Por isso: apaga o marcador de versão da coleção `regular` (cópia ao
// lado), o que faz o WhatsApp reenviar tudo, e provoca a releitura gravando a etiqueta num id alto.
import fs from "node:fs";
import { createRequire } from "node:module";

const Database = createRequire(import.meta.url)("/app/node_modules/better-sqlite3");
const base = "http://127.0.0.1:3000", h = { "X-Api-Key": process.env.CHAVE, "Content-Type": "application/json" };
const NOME = "Atendente", ID = "77", COR = 3;
const api = async (m, p, b) => {
  const r = await fetch(base + p, { method: m, headers: h, body: b ? JSON.stringify(b) : undefined });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${m} ${p.replace(/org_\w+/, "…")} ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
  return j;
};
const ate = async (nome, estado) => {
  for (let i = 0; i < 40; i++) {
    if ((await api("GET", `/api/sessions/${nome}`)).status === estado) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`a sessão não chegou a ${estado}`);
};
(async () => {
  const s = (await api("GET", "/api/sessions?all=true")).filter((x) => x.name.endsWith(process.argv[2]));
  if (s.length !== 1 || s[0].status !== "WORKING") throw new Error("sessão não encontrada ou desconectada");
  const { name, config } = s[0], dir = `/app/.sessions/noweb/${name}`;
  await api("PUT", `/api/sessions/${name}`, { name, config: { ...config, noweb: { ...config.noweb, store: { enabled: true, fullSync: false } } } });
  await ate(name, "WORKING");
  await api("POST", `/api/sessions/${name}/stop`, {});
  await ate(name, "STOPPED");
  try {
    const v = `${dir}/app-state-sync-version-regular.json`;
    if (fs.existsSync(v)) fs.renameSync(v, `${dir}/copia-antes-das-etiquetas.bak`);
    const db = new Database(`${dir}/store.sqlite3`);
    if (!db.prepare("select 1 from labels").get())
      db.prepare("insert into labels (id, data) values (?, ?)").run(ID, JSON.stringify({ id: ID, name: NOME, color: COR }));
    db.close();
  } finally {
    await api("POST", `/api/sessions/${name}/start`, {});
  }
  await ate(name, "WORKING");
  await new Promise((r) => setTimeout(r, 4000));
  await api("PUT", `/api/${name}/labels/${ID}`, { name: NOME, color: COR });
  await new Promise((r) => setTimeout(r, 3000));
  for (const l of await api("GET", `/api/${name}/labels`)) console.info(l.id, l.name, "cor", l.color, "tipo", l.type ?? "-");
  const db = new Database(`${dir}/store.sqlite3`, { readonly: true });
  console.info("formato das conversas etiquetadas:", db.prepare(`select substr("chatId", instr("chatId",'@')) f, count(*) n from "labelAssociations" group by 1`).all());
})().catch((e) => { console.error("ERRO", e.message); process.exit(1); });
