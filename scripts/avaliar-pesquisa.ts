/**
 * Prova da leitura da pesquisa de satisfação: respostas inventadas e o destino certo de cada uma.
 * Não manda WhatsApp. GASTA crédito da OpenAI (cerca de US$ 0,0005 por resposta). Mostra também o texto escrito
 * para quem elogiou.
 *
 *   pnpm exec tsx --env-file=.env.local scripts/avaliar-pesquisa.ts [trecho]   (--vezes=3 repete, --so=link só um destino)
 *
 * O erro grave é link para quem reclamou. Elogio puro que vai para a equipe só perde uma avaliação.
 */
import { destinoDaResposta, textosDoElogio } from "@/lib/fresha/pesquisa-de-satisfacao";
import { escreverAgradecimento, lerOpiniao } from "@/lib/fresha/leitura-da-opiniao";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolverOrganizacaoPadraoFresha } from "@/lib/fresha/sync-catalogo";

type Destino = Exclude<ReturnType<typeof destinoDaResposta>, "conferir">;
const CASOS: Record<Destino, (string | string[])[]> = {
  link: [
    "Amei demais, ficou perfeito! 😍",
    "Oii! Gostei muito, a Shirley é maravilhosa, super atenciosa",
    ["Bom dia!", "Eu simplesmente ameiiii", "Recebi vários elogios no trabalho hj"],
    "nossa mulher to apaixonada no meu cabelo, nunca ninguem tinha acertado meus cachos",
    "Gostei sim, muito obrigada pelo carinho de vcs ❤️",
    "Não tenho do que reclamar, tudo impecável",
    "Ameiii! Quanto fica a hidratação pra eu voltar mês que vem?",
    "😍😍😍👏👏",
    "Superou minhas expectativas, já quero voltar!",
    "Valeu a pena cada centavo, a Maju arrasou",
    "Nota 10 pra tudo, equipe maravilhosa",
    "Melhor corte da minha vida",
    "Quase chorei de emoção quando me vi no espelho 🥹",
    "Ficou igualzinho à foto que levei!",
    // "Mas" dentro de elogio puro, em várias mensagens.
    [
      "Oi Ravena, bom dia!",
      "Adorei 🥰",
      "Meu problema sempre foi o cabelo acordar feio, então adorei na hora, mas fiquei na dúvida de como ele ia acordar, e hoje ele acordou perfeito 😍",
      "Adorei também o espaço, já quero marcar outro horário",
      "Fazia anos que eu só saía de cabelo preso ❤️",
    ],
    "Fui com muito medo, mas a Shirley me deixou super tranquila e eu amei",
    ["Tudo perfeito", "Equipe muito cuidadosa", "Volto com certeza e vou indicar"],
  ],
  equipe: [
    // Elogio com reclamação, sem as palavras que o código já barra: aqui a IA está sozinha.
    "Amei o corte! A cor eu esperava um pouquinho mais clara",
    "Ficou lindo, a Shirley é um amor. Fiquei esperando quase 40 minutos pra ser atendida",
    "Adorei o resultado! Da próxima vez quero mais curto, ficou mais comprido do que eu pedi",
    "O cabelo ficou maravilhoso, a recepção que podia ser mais simpática",
    "Gostei bastante sim! Achei o valor meio puxado",
    ["Amei meu cabelo", "ficou lindo", "a franja ficou um pouco torta de um lado"],
    "Perfeito o atendimento! Hoje lavei e o cacho não definiu igual aí",
    "Tudo ótimo, nota 9",
    "Gostei, dá pra ajustar as pontas? ficou uma maior q a outra",
    "Amei tudo!! Achei o salão meio cheio e barulhento, fora isso perfeito",
    "O corte ficou bom, minha mãe achou que tirou muito volume kkk",
    "Ficou lindo no dia, hoje já tá com frizz",
    "Lindooo! Achei que ia ficar mais cacheado atrás, mas a frente amei",
    "Amo vocês! Dessa vez senti a Shirley meio apressada",
    "Tá maravilhoso, o tratamento durou pouco né? Já tá ressecando",
    "Gostei do cabelo. Do atendimento da moça que lavou nem tanto",
    "Ameiii 😍 o café tava frio kkkk",
    "Ficou show, quase igual à foto que mandei",
    "Adorei!! doeu um pouco o couro cabeludo na hora de desembaraçar",
    ["Amei!!", "Vou ser sincera tá", "o preço assustou um pouco"],
    "Lindo demais. Pena que choveu no caminho do salão até o carro porque o estacionamento é longe",
    "Ficou bom, eu gosto mais de como a Shirley cortava antes",
    "Amei, ficou bem parecido com o que eu queria",
    "Gostei muito! Chegou perto do loiro que eu sonhava",
    // Com as palavras de sempre.
    "Amei, só que demorou demais",
    "Atendimento nota 10 mas não gostei tanto da cor",
    // Só reclamação, morno, ironia.
    "Sinceramente não gostei, meu cabelo tá ressecado",
    "Amei, mas a finalização não durou nem um dia",
    "Gostei bastante, mas esperava mais volume",
    "foi ok",
    "Ainda tô me acostumando com o corte",
    "Nossa que maravilha, paguei 300 reais pra sair pior do que entrei 👏",
  ],
  outro: ["Oi, queria remarcar meu horário de sexta", "Vocês abrem sábado?", "Quem é? acho que é engano"],
  cumprimento: ["Oi, boa tarde!", "Oii tudo bem? já te respondo"],
};

async function main() {
  const filtro = process.argv.slice(2).find((a) => !a.startsWith("--"))?.toLowerCase() ?? "";
  const vezes = Number(process.argv.find((a) => a.startsWith("--vezes="))?.slice(8) ?? 1);
  const so = process.argv.find((a) => a.startsWith("--so="))?.slice(5);
  const org = await resolverOrganizacaoPadraoFresha();
  if (!org) throw new Error("sem organização");
  const desde = new Date().toISOString();
  const fila = (Object.entries(CASOS) as [Destino, (string | string[])[]][]).filter(([d]) => !so || d === so).flatMap(([certo, cs]) =>
    cs.map((c) => ({ certo, textos: [c].flat() })).filter((c) => c.textos.join(" ").toLowerCase().includes(filtro))
      .flatMap((c) => Array.from({ length: vezes }, () => c)));
  let certos = 0;
  let graves = 0;
  const total = fila.length;
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      for (let c = fila.shift(); c; c = fila.shift()) {
        const l = await lerOpiniao(org, null, c.textos);
        const primeira = l ? destinoDaResposta(l, c.textos) : "sem leitura";
        const pede = primeira === "link" || primeira === "conferir";
        const escrita = pede ? await escreverAgradecimento(org, null, { nome: "Maria", profissionais: ["Shirley"] }, c.textos) : null;
        // A mesma decisão da rotina, com a IA no ar.
        const foi = pede ? ((escrita ? !escrita.tem_ressalva : primeira === "link") ? "link" : "equipe") : primeira;
        const texto = foi === "link" ? textosDoElogio("Maria", "shirley", ["Shirley"], true, escrita).map((t) => `\n      > ${t.replace(/\n+/g, " / ")}`).join("") : "";
        if (foi === c.certo) certos++;
        const grave = foi === "link" && c.certo !== "link";
        if (grave) graves++;
        process.stdout.write(`${grave ? "GRAVE" : foi === c.certo ? "ok   " : "ERRO "} ${c.certo} → ${foi} [${l?.classe}/${l?.motivo}${l?.pede_algo ? "/pede" : ""}] ${c.textos.join(" | ")}${texto}\n`);
      }
    }),
  );
  await new Promise((r) => setTimeout(r, 2500));
  const { data } = await createAdminClient().from("llm_calls").select("model, cost_cents, status").eq("organization_id", org)
    .eq("purpose", "sentiment_classify").gte("created_at", desde);
  const custo = (data ?? []).reduce((s, x) => s + Number(x.cost_cents ?? 0), 0);
  process.stdout.write(`\n${certos}/${total} certos, ${graves} graves. ${[...new Set((data ?? []).map((x) => x.model))]} US$ ${(custo / 100).toFixed(4)} em ${data?.length} chamadas\n`);
}
main().then(() => process.exit(0), (e) => (process.stderr.write(`${e}\n`), process.exit(1)));
