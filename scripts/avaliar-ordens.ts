/**
 * Prova da leitura das ordens da gerência: frases inventadas e os campos certos de cada uma.
 * Não lê a agenda nem manda WhatsApp. GASTA crédito da OpenAI (menos de US$ 0,002 por frase).
 *
 *   pnpm exec tsx --env-file=.env.local scripts/avaliar-ordens.ts [trecho]   (--vezes=3 repete)
 *
 * O erro grave é ler um pedido que ela não fez: a prévia ainda a protege, mas é nela que a gerência confia.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { lerOrdem } from "@/lib/fresha/leitura-da-ordem";
import { limparPedido, pareceOrdem, type Pedido } from "@/lib/fresha/ordens-do-gerente";
import { resolverOrganizacaoPadraoFresha } from "@/lib/fresha/sync-catalogo";

const AGORA = new Date("2026-12-29T10:00:00-04:00"); // terça-feira
const [HOJE, AMANHA] = ["2026-12-29", "2026-12-30"];
const VAZIO: Pedido = {
  tipo: "outro", dia: null, ate_dia: null, de: null, ate: null, cliente: null, hora_da_cliente: null,
  novo_dia: null, nova_hora: null, explicacao: null, outra_profissional: false,
};
const TARDE: Pedido = { ...VAZIO, tipo: "desmarcar", dia: HOJE, de: "12:00", ate: "23:59", explicacao: "A Shirley teve um imprevisto de saúde." };

/** Campo ausente em `certo` tem de vir nulo. `/regex/` vale para texto livre. */
type Certo = { [K in keyof Pedido]?: Pedido[K] | RegExp | (string | null)[] };
const CASOS: { frase: string; certo: Certo; anterior?: Pedido }[] = [
  { frase: "eu quero saber quais são os agendamentos de hoje", certo: { tipo: "agenda", dia: HOJE } },
  { frase: "Bom dia! Me manda a agenda da Shirley de amanhã de manhã", certo: { tipo: "agenda", dia: AMANHA, de: [null, "00:00"], ate: "12:00" } },
  { frase: "quem são as clientes de quinta e sexta?", certo: { tipo: "agenda", dia: "2026-12-31", ate_dia: "2027-01-01" } },
  {
    frase: "eu quero que você desmarque todas as clientes da minha agenda hoje à tarde porque eu passei mal e estou indo pro hospital",
    certo: { tipo: "desmarcar", dia: HOJE, de: "12:00", ate: ["23:59", null], explicacao: /^a shirley.*imprevisto/i },
  },
  { frase: "tive uma crise de ansiedade, cancela minhas clientes de hoje", certo: { tipo: "desmarcar", dia: HOJE, explicacao: /^a shirley.*imprevisto/i } },
  { frase: "desmarca a Lia de hoje, preciso levar meu filho no médico", certo: { tipo: "desmarcar", dia: HOJE, cliente: /^lia$/i, explicacao: /^a shirley/i } },
  { frase: "cancela todo mundo de amanhã", certo: { tipo: "desmarcar", dia: AMANHA } },
  { frase: "desmarca as clientes de sábado a partir das 3 da tarde, vai ter um casamento na família", certo: { tipo: "desmarcar", dia: "2027-01-02", de: "15:00", ate: ["23:59", null], explicacao: /casamento|fam[íi]lia|compromisso|imprevisto/i } },
  { frase: "desmarque a Joana de amanhã às 10h, acabou o produto dela", certo: { tipo: "desmarcar", dia: AMANHA, cliente: /^joana$/i, hora_da_cliente: "10:00", explicacao: /produto/i } },
  { frase: "desmarca as da tarde", certo: { tipo: "desmarcar", dia: [null, HOJE], de: "12:00", ate: ["23:59", null] } },
  { frase: "eu quero que você adiante a Maria das 4 horas para as 2, porque abriu um horário", certo: { tipo: "adiantar", dia: [HOJE, null], cliente: /^maria$/i, hora_da_cliente: "16:00", nova_hora: "14:00", novo_dia: [null, HOJE], explicacao: /hor[áa]rio/i } },
  { frase: "vê se a cliente das 17h30 de hoje consegue vir mais cedo, quero adiantar ela", certo: { tipo: "adiantar", dia: HOJE, hora_da_cliente: "17:30" } },
  { frase: "pergunta pra Bia Souza se dá pra remarcar de amanhã 9h pra quinta 10h30", certo: { tipo: "adiantar", dia: AMANHA, cliente: /^bia souza$/i, hora_da_cliente: "09:00", novo_dia: "2026-12-31", nova_hora: "10:30" } },
  { frase: "pode reabrir a agenda de hoje", certo: { tipo: "reabrir", dia: HOJE } },
  { frase: "desmarca as clientes da Maju de hoje à tarde", certo: { tipo: "desmarcar", dia: HOJE, de: "12:00", ate: ["23:59", null], outra_profissional: true } },
  { frase: "agenda a Carla pra amanhã às 15h, corte", certo: { tipo: "outro" } },
  { frase: "vou atender um fornecedor agora, depois te falo", certo: { tipo: "outro" } },
  { frase: "não, só a partir das 15h", anterior: TARDE, certo: { tipo: "desmarcar", dia: HOJE, de: "15:00", ate: ["23:59", null], explicacao: /sa[úu]de/i } },
  { frase: "coloca que foi um problema na energia do salão", anterior: TARDE, certo: { tipo: "desmarcar", dia: HOJE, de: "12:00", ate: "23:59", explicacao: /energia/i } },
  { frase: "às 14h", anterior: { ...VAZIO, tipo: "adiantar", dia: HOJE, cliente: "Bia" }, certo: { tipo: "adiantar", dia: HOJE, cliente: /^bia$/i, nova_hora: "14:00" } },
];

const confere = (v: unknown, certo: unknown): boolean =>
  certo instanceof RegExp ? typeof v === "string" && certo.test(v) : Array.isArray(certo) ? certo.includes(v) : v === (certo ?? null);

async function main() {
  const filtro = process.argv.slice(2).find((a) => !a.startsWith("--"))?.toLowerCase() ?? "";
  const vezes = Number(process.argv.find((a) => a.startsWith("--vezes="))?.slice(8) ?? 1);
  const org = await resolverOrganizacaoPadraoFresha();
  if (!org) throw new Error("sem organização");
  const desde = new Date().toISOString();
  const fila = CASOS.filter((c) => c.frase.toLowerCase().includes(filtro)).flatMap((c) => Array.from({ length: vezes }, () => c));
  const total = fila.length;
  let certos = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let c = fila.shift(); c; c = fila.shift()) {
        const { frase, certo, anterior } = c;
        const lido = await lerOrdem(org, null, frase, anterior ?? null, AGORA);
        const p = lido && limparPedido(lido);
        // Em "outro" a rotina não usa os demais campos.
        const campos = (certo.tipo === "outro" ? ["tipo"] : Object.keys(VAZIO)) as (keyof Pedido)[];
        const erros = p ? campos.filter((k) => !confere(p[k], certo[k] ?? (k === "outra_profissional" ? false : null))) : ["sem leitura"];
        if (/\b(eu|meu|minha|estou|passei|vou|tive|preciso|fiquei|tenho)\b|hospital/i.test(p?.explicacao ?? "")) erros.push("explicacao");
        if (!anterior && !pareceOrdem(frase)) erros.push("barrada antes da IA");
        if (erros.length === 0) certos++;
        process.stdout.write(
          `${erros.length ? "ERRO" : "ok  "} ${frase}\n${erros.length ? `     ${erros.map((k) => `${k}=${JSON.stringify(p?.[k as keyof Pedido])}`).join(" ")}\n` : ""}${p?.explicacao ? `     “${p.explicacao}”\n` : ""}`,
        );
      }
    }),
  );
  await new Promise((r) => setTimeout(r, 2500));
  const { data } = await createAdminClient().from("llm_calls").select("model, cost_cents").eq("organization_id", org)
    .eq("purpose", "sentiment_classify").gte("created_at", desde);
  const custo = (data ?? []).reduce((s, x) => s + Number(x.cost_cents ?? 0), 0);
  process.stdout.write(`\n${certos}/${total} certos. ${[...new Set((data ?? []).map((x) => x.model))]} US$ ${(custo / 100).toFixed(4)} em ${data?.length} chamadas\n`);
}
main().then(() => process.exit(0), (e) => (process.stderr.write(`${e}\n`), process.exit(1)));
