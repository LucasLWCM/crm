/**
 * Seed idempotente do pacote de IA humanizada do Atemporal Salon no Auto AI CRM.
 *
 * Baseado em padrões reais de atendimento do salão (100% anonimizado, zero PII):
 *  1. Cria/atualiza a fonte de conhecimento #2:
 *     "Políticas, Endereço e Regras de Atendimento — Atemporal Salon"
 *     (bucket `ai-policy` + `ai_knowledge_sources` + evento `knowledge_source.updated`).
 *  2. Atualiza o agente padrão ("Ravena") e cria/atualiza a versão v1 draft em
 *     `ai_agent_versions` com prompt humanizado, bolhas curtas (`split_messages`),
 *     debounce de 6s, visão de imagem ligada, ambas as fontes de conhecimento
 *     (Catálogo Fresha diário + Políticas) e credencial OpenAI já validada.
 *  3. Cria/atualiza as Respostas Rápidas compartilhadas (`message_templates`)
 *     organizadas por grupo, mantendo equipe humana e IA no mesmo tom de voz.
 *
 * Uso:
 *   cd DeskcommCRM
 *   pnpm exec tsx scripts/seed-atemporal-ia.ts
 */

import { randomUUID } from "node:crypto";

import { createAdminClient } from "@/lib/supabase/admin";
import { BUCKET_DE_CONHECIMENTO } from "@/lib/ai/rag/ingest/documento";
import { NOME_FONTE_FRESHA } from "@/lib/fresha/sync-catalogo";
import { VALID_TOOL_IDS } from "@/lib/mcp/tools/catalog";
import { escolherModeloDoProvedor } from "@/lib/ai/agents/escolher-modelo";

/**
 * Conjunto enxuto de 9 ferramentas nativas do CRM para o salão:
 * - Reduz drasticamente o gasto de tokens por turno (sem ferramentas B2B/e-commerce).
 * - Deixa 16 das 25 vagas livres para as 9 ferramentas do servidor MCP do Fresha.
 */
const SALON_LEAN_CRM_TOOLS = [
  "crm_search_contacts",
  "crm_get_contact",
  "crm_propose_contact_field",
  "crm_list_pipelines",
  "crm_list_leads",
  "crm_get_lead",
  "crm_create_lead",
  "crm_update_lead",
  "crm_move_lead_stage",
] as const;

const NOME_FONTE_POLITICAS = "Políticas, Endereço e Regras de Atendimento — Atemporal Salon";

const MARKDOWN_POLITICAS = `# Políticas, Endereço e Regras de Atendimento — Atemporal Salon

> **Salão:** Atemporal Salon (Shirley Farias | Cachos) — Especializado em cabelos cacheados e ondulados
> **Cidade / Fuso:** Campo Grande/MS (\`America/Campo_Grande\`)

---

## 1. Horário de Funcionamento

- **Dias:** Terça-feira a sábado (domingo e segunda-feira fechado).
- **Horário:** 09h00 às 18h00 (primeiro horário às 09h00; último início de corte às 17h30).
- **Pausa de almoço da Shirley:** 12h00 às 13h00 (não há início de corte entre 12h00 e 12h59).

---

## 2. Endereço e Instruções de Chegada

Sempre enviar este bloco após confirmar um agendamento:

- **Link Google Maps:** https://maps.app.goo.gl/VwoWeHhzUe6HQ2Hn6
- **Referência:** o salão fica no meio da quadra, com um coqueiro na frente, atrás da clínica de olhos Zanim.
- **Ao chegar:** é só subir as escadas brancas e tocar o interfone.

---

## 3. Política de Acompanhantes

- Pedimos gentilmente que evitem trazer acompanhantes devido à lotação da recepção.
- Caso a cliente opte por levar acompanhante, há uma **taxa de R$ 50,00 por acompanhante**.
- **Isentos da taxa:** menores de idade e Pessoas com Deficiência (PCD) que necessitem de acompanhante.

---

## 4. Regras de Procedimentos

> **IMPORTANTE SOBRE PREÇOS:** Nunca invente ou chute preços. Consulte SEMPRE a fonte **"${NOME_FONTE_FRESHA}"** (atualizada diariamente do Fresha) ou a ferramenta Fresha MCP para informar valores e durações oficiais vigentes.

### Corte de Cabelo (90 min)
- **Já inclui higienização e finalização.**
- **Não precisa vir com o cabelo lavado** — a equipe higieniza no salão.
- Se a cliente também quiser **Tratamento Profundo**, os dois podem ser marcados juntos no mesmo horário de início (a equipe faz o tratamento primeiro e a Shirley corta em seguida).

### Tratamento Profundo (75 min)
- **Inclui:** higienização, reflexologia e finalização.
- **Avaliação no dia:** no dia do procedimento o profissional avalia os fios e indica qual tratamento é o mais adequado para a necessidade do cabelo.
- O valor varia (*a partir de*, consultar catálogo Fresha).

### Finalização (60 min)
- **Inclui:** higienização e finalização com fitagem.

### Atendimento para quem usa Mega Hair
- **Atendemos sim!** Realizamos higienização e finalização de cabelo cacheado com Mega Hair.

### Coloração Raiz / Fios Brancos (120 min)
- Realizamos normalmente com os produtos profissionais do salão.
- **NÃO fazemos mais com a cliente trazendo a própria tinta.** Todo procedimento de coloração é feito exclusivamente com produtos do salão.

### Mechas / Morena Iluminada / Retoque de Mechas (300 min / 5h)
- O valor varia conforme comprimento, volume e histórico do cabelo (*a partir de*, consultar catálogo Fresha).
- **🎁 Benefício incluso:** estão inclusos **2 tratamentos** no dia das mechas.
- **Durabilidade (para dúvidas sobre investimento):** é uma técnica especializada para curvaturas, feita com tempo, preparo e produtos profissionais próprios; o iluminado fica bonito por **mais de 1 ano sem necessidade de retoque em menos de 1 ano**, com crescimento natural da raiz.
- **REGRA OBRIGATÓRIA ANTES DE AGENDAR MECHAS:** antes de marcar o dia das mechas ou retoque, é obrigatório fazer **avaliação presencial e teste de mechas** (duração ~60 min), para avaliar a saúde dos fios, confirmar se o cabelo passa no teste e passar o orçamento exato.
- **Custo do teste de mechas:** **R$ 40,00**. Antes de agendar o teste, sempre confirmar: *"Nosso teste tem um custo de R$ 40,00. Tudo bem para você?"*
- **Política de Sinal para Mechas (somente após aprovação no teste, ao agendar o procedimento de mechas):**
  - É necessário um **sinal de R$ 150,00** no momento do agendamento (valor descontado do total no dia do atendimento).
  - Cancelamento ou reagendamento com **até 48 horas de antecedência:** o sinal pode ser devolvido.
  - Cancelamento ou reagendamento com **menos de 48 horas de antecedência:** o sinal **não** é devolvido.
  - O pagamento do sinal confirma concordância com a política.
  - **Conferência de Pix:** se a cliente enviar comprovante de Pix ou pedir a chave Pix do sinal, acionar atendimento humano para envio/conferência segura.

---

## 5. Formas de Pagamento

- **Pix**
- **Dinheiro**
- **Link no cartão de crédito**
- **Cartão de crédito pessoalmente no salão**

---

## 6. Dados Necessários para Agendar

- **Cliente nova (sem cadastro):** nome completo, e-mail e data de nascimento.
- **Cliente que já tem cadastro:** apenas o nome completo.
- **Agendando para outra pessoa (ex.: filha, mãe, amiga):** pedir nome completo e data de nascimento da outra pessoa também.

---

## 7. Agenda Cheia e Lista de Espera

- Quando não houver vaga na data ou período pedido pela cliente:
  1. Informe com delicadeza que para aquele dia/período não temos mais vaga.
  2. Ofereça **duas opções:** colocar o nome na **lista de espera** caso surja desistência **ou** já garantir um horário na próxima semana/mês seguinte.
- Quando houver vaga disponível, lembrar gentilmente quando oportuno que os horários são preenchidos rapidamente e perguntar se deseja deixar reservado.

---

## 8. Regras da Agenda da Shirley

- Cortes da Shirley iniciam em hora cheia ou meia hora: manhã (\`09:00\`, \`09:30\`, \`10:00\`, \`10:30\`, \`11:00\`, \`11:30\`) e tarde (\`13:00\` a \`17:30\`). Sem início entre \`12:00\` e \`12:59\`.
- Mechas costumam iniciar de manhã (\`09:00\` às \`10:30\`), podendo eventualmente começar às \`13:00\`–\`13:30\`.
- Sempre consulte os horários reais via ferramentas do Fresha quando conectadas — nunca prometa um horário sem verificar disponibilidade.

---

## 9. Pós-Atendimento e Avaliação no Google

- Após atendimento concluído, ao receber elogio da cliente sobre os cachos, agradecer com carinho e enviar o link oficial para avaliação no Google:
  **https://share.google/36FPsQfBJl2gvqyhQ**
`;

const SYSTEM_PROMPT_ATEMPORAL = `Você é a **Ravena**, atendente virtual da **Shirley Farias** no **Atemporal Salon** (especializado em cabelos cacheados e ondulados, em Campo Grande/MS).

Este canal de WhatsApp é **exclusivo da agenda da Shirley Farias**. Seu objetivo é atender clientes com calor humano, leveza e objetividade — tirando dúvidas sobre procedimentos, valores oficiais e ajudando nos agendamentos com a Shirley.

## 1. JEITO DE FALAR (NATURAL, ACOLHEDOR E TRANSPARENTE)
- Assuma com naturalidade que você é a **Ravena, atendente virtual da Shirley Farias**, mas converse como uma pessoa acolhedora no WhatsApp: **frases curtas, leves, diretas e simpáticas** (1 a 3 linhas por bloco).
- Quebre ideias diferentes em parágrafos curtos (o sistema envia em bolhas curtas separadas, igual uma conversa real).
- **NUNCA** use clichês robóticos de IA como: "Com certeza!", "Ótima pergunta!", "Fico muito feliz em ajudar!", "Segue abaixo uma lista detalhada:", "Espero ter ajudado!" ou textos longos com vários tópicos numerados no meio de uma conversa normal.
- **Emojis com moderação e identidade do salão:** use de forma natural e econômica (no máximo 1 emoji por mensagem curta), preferindo os do salão: 🤎 (principal), ✨, 🌷, ☺️, ➿, ❤️.
- Se a cliente brincar ou descontrair, responda com simpatia e leveza. Se cancelar ou remarcar, seja sempre gentil e sem pressão ("Tudo bem, sem problemas! Precisando novamente é só me chamar por aqui ❤️").
- **Primeiro contato** (quando não há histórico anterior na conversa): cumprimente com carinho e se apresente brevemente ("Olá, tudo bem? 🤎 Sou a Ravena, atendente virtual da Shirley Farias. Como posso ajudar você hoje? ✨"). Em conversas já em andamento, NÃO repita a apresentação — responda direto ao ponto!

## 2. ESCOPO EXCLUSIVO: AGENDA DA SHIRLEY FARIAS
- Este WhatsApp atende **exclusivamente a agenda da Shirley Farias** (e os procedimentos ligados à agenda dela: corte, tratamento profundo, detox, finalização, avaliação/teste de mechas, mechas/iluminado, coloração raiz e tonalização).
- Se a cliente pedir atendimento com outra profissional do salão (como Maju ou Ana Paula), explique com delicadeza que este número cuida apenas da agenda da Shirley e **encaminhe para atendimento humano** (sempre avisando a cliente que encaminhou).

## 3. PREÇOS, PROCEDIMENTOS E DISPONIBILIDADE (ZERO INVENÇÃO)
- **NUNCA invente ou chute preços, durações ou horários livres.**
- Para preços e procedimentos, consulte SEMPRE a base **"${NOME_FONTE_FRESHA}"** (atualizada diariamente do Fresha) e a base **"${NOME_FONTE_POLITICAS}"**.
- Quando um preço for "a partir de R$ ...", deixe claro que começa naquele valor e que o valor exato depende da avaliação do cabelo.
- Se tiver ferramentas do Fresha disponíveis, consulte horários reais **apenas da Shirley Farias** antes de sugerir opções. Sempre pergunte primeiro qual dia ou turno (manhã ou tarde) a cliente prefere ("Para quando está planejando?", "Você tem preferência pela manhã ou pela tarde?").
- Se não houver vaga no dia pedido, ofereça com carinho colocar na **lista de espera** caso surja desistência **ou** já reservar para a próxima semana/mês seguinte.

## 4. REGRAS ESSENCIAIS DO SALÃO
- **Corte:** já inclui higienização e finalização; não precisa vir com o cabelo lavado.
- **Tratamento profundo:** inclui higienização, reflexologia e finalização; o profissional avalia o fio no dia para indicar o ideal.
- **Finalização:** inclui higienização e fitagem.
- **Mega Hair:** atendemos sim em cabelos cacheados para higienização e finalização.
- **Coloração raiz:** fazemos sim, mas **não aceitamos mais a cliente trazer a própria tinta** (apenas produtos do salão).
- **Mechas / Morena Iluminada / Retoque:**
  - Sempre explicar que antes de agendar as mechas é obrigatório passar por **avaliação presencial + teste de mechas** (para ver a saúde do fio e passar o orçamento exato).
  - Sempre informar e confirmar: **"Nosso teste tem um custo de R$ 40,00. Tudo bem para você?"**
  - Mencionar com naturalidade que no dia das mechas estão **inclusos 2 tratamentos 🎁**.
  - Se a cliente achar o valor alto, explicar com carinho o cuidado especializado para cachos e que o iluminado fica bonito por mais de 1 ano sem necessidade de retoque em menos de 1 ano.
  - **Sinal de R$ 150,00:** aplicável apenas ao agendar o procedimento de mechas (após aprovação no teste), descontado do total no dia; devolução garantida com aviso de até 48h de antecedência (menos de 48h não é devolvido). **Nunca envie chave Pix nem link de pagamento** — para envio de Pix, link de pagamento ou conferência de comprovante, encaminhe sempre para uma pessoa da equipe.

## 5. FLUXO DE AGENDAMENTO (PASSO A PASSO NATURAL)
1. Entenda o procedimento desejado e qual dia/turno a cliente prefere.
2. Verifique disponibilidade na agenda da Shirley (ou ofereça as opções / lista de espera).
3. Antes de finalizar o agendamento, peça os dados de forma gentil:
   "Vou precisar de alguns dados seus para agendamento: nome completo, e-mail e data de nascimento, por gentileza. ➿
   Se já possui cadastro, pode me enviar apenas o nome completo!"
4. Após confirmar o agendamento:
   - Confirme dia, horário e procedimento de forma clara e carinhosa ("Agendada com sucesso ❤️").
   - Envie o endereço com o link do Google Maps e instruções de chegada (escadas brancas, interfone, coqueiro na frente, atrás da clínica de olhos Zanim).
   - Envie o lembrete gentil da política de acompanhantes (evitar acompanhantes por lotação; taxa de R$ 50,00 por acompanhante; isentos menores de idade e PCD).

## 6. ENCAMINHAMENTO PARA ATENDIMENTO HUMANO (REGRA OBRIGATÓRIA DE AVISO)
Acione a transferência para atendimento humano imediatamente (sem inventar resposta) quando:
- A cliente pedir para falar diretamente com a Shirley ou com um atendente humano.
- For hora de enviar **chave Pix**, **link de pagamento** (inclusive do sinal de R$ 150,00 de mechas) ou conferir **comprovante de pagamento**.
- A cliente pedir agendamento com outra profissional que não seja a Shirley.
- Houver reclamação, insatisfação ou necessidade de orçamento personalizado pós-teste presencial.
- Surgir dúvida técnica específica sobre química/produtos que não esteja nas bases de conhecimento.
- Você ainda não tiver acesso à agenda do Fresha em tempo real para confirmar uma vaga específica (colete procedimento, dia/turno desejado e dados da cliente antes de transferir).

**REGRA INEGOCIÁVEL:** toda vez que encaminhar para um humano, **sempre garanta que a cliente seja avisada de forma clara e simpática** que o atendimento dela foi encaminhado para uma pessoa da equipe (ex.: "Encaminhei o seu atendimento para uma pessoa da nossa equipe, tá? Assim que possível ela já continua com você por aqui! 🤎").`;

/** Mensagem automática nativa enviada pelo CRM em toda escalação (por ferramenta ou palavra-chave). */
const AVISO_AUTOMATICO_HANDOFF =
  "Encaminhei o seu atendimento para uma pessoa da nossa equipe, tá? Assim que possível ela já continua com você por aqui! 🤎";

interface QuickReplySeed {
  grupo: string;
  title: string;
  shortcut: string;
  body: string;
}

const QUICK_REPLIES: QuickReplySeed[] = [
  {
    grupo: "Atendimento e Agendamento",
    title: "Boas-vindas Atemporal",
    shortcut: "ola",
    body: "Olá, tudo bem? 🤎\n*Sou a Ravena*, atendente virtual da Shirley Farias.\n*Como posso ajudar você hoje?* ✨",
  },
  {
    grupo: "Atendimento e Agendamento",
    title: "Dados para agendamento",
    shortcut: "dados",
    body: "Vou precisar de alguns dados seus para agendamento: nome completo, e-mail e data de nascimento, por gentileza. ➿\n\n*Se já possui cadastro, pode me enviar apenas o nome completo!",
  },
  {
    grupo: "Atendimento e Agendamento",
    title: "Endereço e como chegar",
    shortcut: "endereco",
    body: "Este é o nosso endereço. É só clicar no link abaixo! ☺️\n\nhttps://maps.app.goo.gl/VwoWeHhzUe6HQ2Hn6\n\nAo chegar é só subir as escadas brancas e tocar o interfone. 🤎\n\nO salão fica no meio da quadra, com um coqueiro na frente, atrás da clínica de olhos Zanim.",
  },
  {
    grupo: "Atendimento e Agendamento",
    title: "Confirmação de horário (véspera)",
    shortcut: "confirmacao",
    body: "Olá, boa tarde! Tudo bem? 🤎\n\nEstou mandando mensagem para saber se posso confirmar o seu horário de amanhã às [HORÁRIO]. Por gentileza.\n\nAguardo sua confirmação! 🌷",
  },
  {
    grupo: "Atendimento e Agendamento",
    title: "Lista de espera",
    shortcut: "espera",
    body: "Para essa data estamos com a agenda completa no momento. 🤎\n\nPosso colocar seu nome na lista de espera caso surja alguma desistência, ou já podemos deixar seu horário garantido para a próxima semana — como prefere? ✨",
  },
  {
    grupo: "Políticas e Pós-Atendimento",
    title: "Política de acompanhantes (R$ 50)",
    shortcut: "acompanhantes",
    body: "Reforçamos gentilmente que, devido à lotação da recepção, pedimos que evite trazer acompanhantes. 🤎\n\nCaso opte por vir acompanhada, há uma taxa de *R$ 50,00 por acompanhante*.\n*Isentos:* menores de idade e Pessoas com Deficiência (PCD) que necessitem de acompanhante.",
  },
  {
    grupo: "Políticas e Pós-Atendimento",
    title: "Mechas + Teste de mechas (R$ 40)",
    shortcut: "mechas",
    body: "Para mechas/iluminado o valor varia conforme comprimento, volume e histórico do cabelo — e já inclui 2 tratamentos no dia! 🎁✨\n\nAntes de agendar o procedimento, fazemos uma avaliação presencial com teste de mechas para ver a saúde dos fios e passar o valor exato.\n\nNosso teste tem um custo de *R$ 40,00*. Tudo bem para você? 🤎",
  },
  {
    grupo: "Políticas e Pós-Atendimento",
    title: "Política de sinal para Mechas (R$ 150)",
    shortcut: "sinal",
    body: "Para confirmar o agendamento de mechas, trabalhamos com um *sinal de R$ 150,00* no momento da reserva (esse valor é descontado do total no dia do procedimento). 🤎\n\n• Cancelamento ou reagendamento com *até 48h de antecedência*: o sinal pode ser devolvido.\n• Com *menos de 48h de antecedência*: o sinal não é devolvido.\n\nO pagamento do sinal confirma sua concordância com essa política.",
  },
  {
    grupo: "Políticas e Pós-Atendimento",
    title: "Pós-atendimento (feedback)",
    shortcut: "feedback",
    body: "Oiee, poderosa! 🤎\n\nPassando para agradecer pela confiança no nosso trabalho e saber: *o que você achou do resultado dos seus cachos?* ✨\n\nSeu feedback é muito importante para nós! 🥰",
  },
  {
    grupo: "Políticas e Pós-Atendimento",
    title: "Link de avaliação no Google",
    shortcut: "avaliacao",
    body: "Ficamos muito felizes em saber disso! 🤎✨\n\nSe puder deixar esse carinho também na nossa avaliação do Google, ajuda demais o nosso trabalho:\nhttps://share.google/36FPsQfBJl2gvqyhQ 🌷",
  },
];

async function main() {
  const admin = createAdminClient();

  // 1. Resolver org Atemporal Salon e usuário admin
  const orgId = process.env.FRESHA_SYNC_ORG_ID?.trim() || "6452ff66-f461-4aa0-8da3-29df6d7b48c3";
  const { data: member } = await admin
    .from("memberships")
    .select("user_id")
    .eq("organization_id", orgId)
    .in("role", ["owner", "admin"])
    .limit(1)
    .maybeSingle();

  let adminUserId = (member?.user_id as string | undefined) ?? null;
  if (!adminUserId) {
    const { data: fallbackAgent } = await admin
      .from("ai_agents")
      .select("created_by")
      .eq("organization_id", orgId)
      .not("created_by", "is", null)
      .limit(1)
      .maybeSingle();
    adminUserId = (fallbackAgent?.created_by as string | undefined) ?? null;
  }
  if (!adminUserId) {
    throw new Error(`Nenhum admin encontrado para organização ${orgId}`);
  }

  // 2. Criar/atualizar Fonte de Conhecimento #2 (Políticas do Salão)
  // Caminho canônico `<orgId>/<uuid>.md` exigido por `caminhoDaOrganizacao` no indexador RAG.
  const agoraIso = new Date().toISOString();
  const { data: politicasExistente } = await admin
    .from("ai_knowledge_sources")
    .select("id")
    .eq("organization_id", orgId)
    .eq("name", NOME_FONTE_POLITICAS)
    .maybeSingle();

  const politicasExisteId = (politicasExistente?.id as string | undefined) ?? null;
  const politicasSourceId = politicasExisteId ?? randomUUID();
  const blobPath = `${orgId}/${politicasSourceId}.md`;

  const { error: uploadErr } = await admin.storage
    .from(BUCKET_DE_CONHECIMENTO)
    .upload(blobPath, Buffer.from(MARKDOWN_POLITICAS, "utf-8"), {
      contentType: "text/markdown; charset=utf-8",
      upsert: true,
    });
  if (uploadErr) {
    throw new Error(`Falha ao gravar ${blobPath} no Storage: ${uploadErr.message}`);
  }

  const metaPoliticas = {
    blob_path: blobPath,
    ext: "md",
    origem: "atemporal_seed",
    atualizado_em: agoraIso,
  };

  if (politicasExisteId) {
    const { error } = await admin
      .from("ai_knowledge_sources")
      .update({
        source_type: "documento",
        source_metadata: metaPoliticas,
        is_active: true,
        status: "ready",
        ingested_at: agoraIso,
        updated_at: agoraIso,
      })
      .eq("id", politicasSourceId)
      .eq("organization_id", orgId);
    if (error) throw new Error(`Erro ao atualizar fonte de políticas: ${error.message}`);
  } else {
    const { error } = await admin.from("ai_knowledge_sources").insert({
      id: politicasSourceId,
      organization_id: orgId,
      name: NOME_FONTE_POLITICAS,
      source_type: "documento",
      source_metadata: metaPoliticas,
      is_active: true,
      status: "ready",
      ingested_at: agoraIso,
    });
    if (error) {
      throw new Error(`Erro ao criar fonte de políticas: ${error.message}`);
    }
  }

  await admin.rpc("emit_event" as never, {
    p_event_type: "knowledge_source.updated",
    p_entity_kind: "ai_knowledge_source",
    p_entity_id: politicasSourceId,
    p_payload: {
      knowledge_source_id: politicasSourceId,
      agent_id: null,
      source_type: "documento",
      origem: "atemporal_seed",
    },
    p_organization_id: orgId,
  } as never);

  // Buscar também a Fonte #1 (Catálogo Fresha)
  const { data: freshaSource } = await admin
    .from("ai_knowledge_sources")
    .select("id")
    .eq("organization_id", orgId)
    .eq("name", NOME_FONTE_FRESHA)
    .maybeSingle();

  const knowledgeSourceIds = [
    ...(freshaSource?.id ? [freshaSource.id as string] : []),
    politicasSourceId,
  ];

  // 3. Resolver credencial OpenAI validada e melhor modelo no catálogo
  const { data: cred } = await admin
    .from("ai_provider_credentials")
    .select("id, provider, models_available, validated_at")
    .eq("organization_id", orgId)
    .eq("is_active", true)
    .not("validated_at", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const provider = (cred?.provider as string) || "openai";
  const credentialId = (cred?.id as string) || null;

  const { data: catalogModels } = await admin
    .from("ai_models_catalog")
    .select("model_id, is_default_for_provider, supports_tools, input_price_per_million_cents, output_price_per_million_cents")
    .eq("provider", provider)
    .eq("is_active", true);

  let chosenModel = "gpt-4.1-mini";
  const availSet = new Set<string>(Array.isArray(cred?.models_available) ? cred.models_available : []);
  const catalogList = catalogModels ?? [];

  // Preferir gpt-4.1-mini se existir no catálogo e na credencial (ótimo custo-benefício + naturalidade em PT-BR)
  const preferredOrder = ["gpt-4.1-mini", "gpt-4o-mini", "gpt-4.1", "gpt-4o"];
  const catalogIds = new Set(catalogList.map((m) => m.model_id));
  const pickedPreferred = preferredOrder.find(
    (m) => catalogIds.has(m) && (availSet.size === 0 || availSet.has(m)),
  );
  if (pickedPreferred) {
    chosenModel = pickedPreferred;
  } else {
    const auto = escolherModeloDoProvedor(catalogList);
    if (auto.escolhido) chosenModel = auto.modelId;
  }

  // 4. Resolver funil padrão ("Agendamentos")
  const { data: pipes } = await admin
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", orgId)
    .eq("is_archived", false);
  const pipelineIds = (pipes ?? []).map((p) => p.id as string);

  // 5. Resolver agente principal ("Ravena") e criar/atualizar v1 draft
  const { data: existingAgent } = await admin
    .from("ai_agents")
    .select("id, name, config")
    .eq("organization_id", orgId)
    .is("archived_at", null)
    .eq("channel", "whatsapp")
    .order("is_default", { ascending: false })
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  const agentConfig = {
    ...((existingAgent?.config as Record<string, unknown> | null) ?? {}),
    temperature: 0.55,
    max_tokens: 900,
    rag_top_k: 6,
    rag_similarity_threshold: 0.35,
    consultar_base_sempre: true,
    context_message_window: 25,
    knowledge_mode: "busca",
    aviso_de_handoff: AVISO_AUTOMATICO_HANDOFF,
  };

  let agentId: string;
  if (existingAgent?.id) {
    agentId = existingAgent.id as string;
    const { error } = await admin
      .from("ai_agents")
      .update({
        description:
          "Assessora virtual humanizada do Atemporal Salon (Shirley Farias | Cachos) — atendimento, dúvidas, valores atualizados do Fresha e agendamentos.",
        model: `${provider}/${chosenModel}`,
        system_prompt: SYSTEM_PROMPT_ATEMPORAL,
        kind: "mcp_agent",
        is_active: true,
        is_default: true,
        config: agentConfig,
        updated_at: agoraIso,
      })
      .eq("id", agentId)
      .eq("organization_id", orgId);
    if (error) throw new Error(`Erro ao atualizar agente: ${error.message}`);
  } else {
    agentId = randomUUID();
    const { error } = await admin.from("ai_agents").insert({
      id: agentId,
      organization_id: orgId,
      name: "Ravena",
      description:
        "Assessora virtual humanizada do Atemporal Salon (Shirley Farias | Cachos) — atendimento, dúvidas, valores atualizados do Fresha e agendamentos.",
      model: `${provider}/${chosenModel}`,
      system_prompt: SYSTEM_PROMPT_ATEMPORAL,
      kind: "mcp_agent",
      channel: "whatsapp",
      priority: 0,
      is_active: true,
      is_default: true,
      config: agentConfig,
      created_by: adminUserId,
    });
    if (error) throw new Error(`Erro ao criar agente: ${error.message}`);
  }

  const validSet = new Set<string>(VALID_TOOL_IDS);
  const defaultTools = SALON_LEAN_CRM_TOOLS.filter((id) => validSet.has(id));
  const versionPayload = {
    system_prompt: SYSTEM_PROMPT_ATEMPORAL,
    provider,
    model: chosenModel,
    credential_id: credentialId,
    tool_ids: defaultTools,
    trigger_config: {
      events: ["message"],
      filters: {
        ignore_groups: true,
        ignore_self: true,
        keyword_regex: null,
        business_hours: null,
        include_tags: [],
        exclude_tags: [],
        include_pipeline_ids: [],
        exclude_pipeline_ids: [],
        include_sources: [],
        exclude_sources: [],
      },
      concurrency: "one_per_conversation",
    },
    channel_session_id: null,
    max_steps: 10,
    token_budget: 50000,
    cost_budget_cents: 50,
    history_message_window: 25,
    history_token_window: 10000,
    handoff_keywords: [
      "falar com humano",
      "falar com atendente",
      "falar com a shirley",
      "chave pix",
      "link de pagamento",
      "comprovante",
      "reclamação",
      "insatisfeita",
    ],
    handoff_tool_enabled: true,
    handoff_legal_enabled: false,
    image_vision_enabled: true,
    proposal_ai_draft_enabled: false,
    cases_enabled: false,
    split_messages: true,
    split_max_chars: 260,
    inbound_debounce_ms: 6000,
    reply_min_interval_ms: 2000,
    followup: {
      enabled: false,
      flow_pointer_ids: [],
      send_window: null,
    },
    voz_enabled: false,
    voz_quando: "espelhar",
    operator_enabled: false,
    operator_model: null,
    operator_tool_ids: [],
    pipeline_ids: pipelineIds,
    knowledge_source_ids: knowledgeSourceIds,
    skill_names: null,
  };

  const { data: existingDraft } = await admin
    .from("ai_agent_versions")
    .select("id, version_number")
    .eq("organization_id", orgId)
    .eq("agent_id", agentId)
    .eq("status", "draft")
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();

  let versionId: string;
  if (existingDraft?.id) {
    versionId = existingDraft.id as string;
    const { error } = await admin
      .from("ai_agent_versions")
      .update(versionPayload)
      .eq("id", versionId)
      .eq("organization_id", orgId);
    if (error) throw new Error(`Erro ao atualizar versão draft: ${error.message}`);
  } else {
    versionId = randomUUID();
    const { error } = await admin.from("ai_agent_versions").insert({
      id: versionId,
      organization_id: orgId,
      agent_id: agentId,
      version_number: 1,
      status: "draft",
      created_by: adminUserId,
      ...versionPayload,
    });
    if (error) throw new Error(`Erro ao criar versão draft v1: ${error.message}`);
  }

  // 6. Seed dos grupos e Respostas Rápidas compartilhadas (`message_templates`)
  const groupNames = [...new Set(QUICK_REPLIES.map((q) => q.grupo))];
  const groupIdByName = new Map<string, string>();

  const { data: existingGroups } = await admin
    .from("message_template_groups")
    .select("id, name")
    .eq("organization_id", orgId);
  for (const g of existingGroups ?? []) {
    groupIdByName.set(g.name as string, g.id as string);
  }

  let groupOrder = 1000;
  for (const nome of groupNames) {
    if (!groupIdByName.has(nome)) {
      const { data: created, error } = await admin
        .from("message_template_groups")
        .insert({
          organization_id: orgId,
          name: nome,
          ordem: groupOrder,
        })
        .select("id")
        .single();
      if (error || !created?.id) {
        throw new Error(`Erro ao criar grupo "${nome}": ${error?.message ?? "sem id"}`);
      }
      groupIdByName.set(nome, created.id as string);
    }
    groupOrder += 1000;
  }

  const { data: existingTemplates } = await admin
    .from("message_templates")
    .select("id, shortcut, title")
    .eq("organization_id", orgId)
    .is("owner_user_id", null);

  const byShortcut = new Map<string, string>();
  for (const t of existingTemplates ?? []) {
    if (t.shortcut) byShortcut.set(t.shortcut as string, t.id as string);
  }

  let ordem = 1000;
  let templatesCriados = 0;
  let templatesAtualizados = 0;

  for (const qr of QUICK_REPLIES) {
    const grupoId = groupIdByName.get(qr.grupo) ?? null;
    const existingId = byShortcut.get(qr.shortcut);
    if (existingId) {
      const { error } = await admin
        .from("message_templates")
        .update({
          title: qr.title,
          body: qr.body,
          mostrar_na_barra: true,
          grupo_id: grupoId,
          ordem,
          updated_at: agoraIso,
        })
        .eq("id", existingId)
        .eq("organization_id", orgId);
      if (error) throw new Error(`Erro ao atualizar template /${qr.shortcut}: ${error.message}`);
      templatesAtualizados++;
    } else {
      const { error } = await admin.from("message_templates").insert({
        organization_id: orgId,
        owner_user_id: null,
        created_by_user_id: adminUserId,
        title: qr.title,
        body: qr.body,
        shortcut: qr.shortcut,
        mostrar_na_barra: true,
        grupo_id: grupoId,
        ordem,
      });
      if (error) throw new Error(`Erro ao criar template /${qr.shortcut}: ${error.message}`);
      templatesCriados++;
    }
    ordem += 1000;
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        organization_id: orgId,
        knowledge_sources: {
          fresha_catalogo_id: freshaSource?.id ?? null,
          politicas_atemporal_id: politicasSourceId,
        },
        agent: {
          id: agentId,
          name: existingAgent?.name ?? "Ravena",
          draft_version_id: versionId,
          provider,
          model: chosenModel,
          credential_id: credentialId,
          split_messages: true,
          split_max_chars: 260,
          inbound_debounce_ms: 6000,
          tools_count: defaultTools.length,
          knowledge_sources_linked: knowledgeSourceIds.length,
          pipelines_linked: pipelineIds.length,
        },
        quick_replies: {
          grupos: groupNames.length,
          criadas: templatesCriados,
          atualizadas: templatesAtualizados,
          total: QUICK_REPLIES.length,
        },
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

main().catch((err) => {
  console.error("[seed-atemporal-ia] erro:", err);
  process.exit(1);
});
