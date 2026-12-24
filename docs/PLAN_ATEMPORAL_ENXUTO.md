# Mapa de Arquitetura e Plano de Enxugamento — CRM Atemporal Salon

> **Documento vivo de coordenação e auditoria.**
> Qualquer IA (ou engenheiro) que continuar ou revisar este projeto deve ler este arquivo primeiro, conferir a seção **Status Atual** no final e seguir estritamente as regras de verificação de cada fase.

---

## 1. Contexto do Projeto

| Campo | Valor |
|---|---|
| **Negócio** | **Atemporal Salon** — marca do CRM: **`Auto AI CRM`** (atendimento WhatsApp + IA + CRM + integração Fresha) |
| **Base de código** | Fork enxuto do `DeskcommCRM` (upstream `bb402d6058`) |
| **Repositório GitHub** | `https://github.com/LucasLWCM/crm.git` (`origin`) · original em `upstream` |
| **Branch de trabalho** | `feat/atemporal-enxuto` (ramificada de `origin/main` `009c3dcf7f`) |
| **Stack** | Next.js 16.5 (App Router + Turbopack), React 19, TypeScript 6, Tailwind v4, pnpm 9.15.9 |
| **Banco / Auth / Storage** | **Supabase Cloud** (`gavceptmkeedpwzxetot.supabase.co`, PostgreSQL 17.12, `baseline.sql` aplicado com 261 tabelas) |
| **Agenda & Caixa reais** | Continuam no **Fresha** (já existe integração local em `fresha_api/` e análise de regras em `../analise/padrao_agenda_shirley.md`) |
| **WhatsApp local (pendente)** | WAHA + Redis via Docker Desktop (aguardando instalação do Docker Desktop no Windows) |

---

## 2. Regras de Ouro (Para Qualquer IA Executando ou Auditando)

1. **Zero remoção cega:** antes de remover qualquer rota, componente ou biblioteca, mapear todos os imports no projeto (`app/`, `components/`, `lib/`, `hooks/`, `workers/`).
2. **Um commit atômico por fase (ou subfase):** mensagem clara em português, seguido de push para `origin feat/atemporal-enxuto`.
3. **Gate obrigatório antes de avançar de fase:** `pnpm typecheck` deve passar com **0 erros** (e `pnpm build` a partir da Fase 3).
4. **Não dropar tabelas do banco:** o schema no Supabase permanece intacto durante o enxugamento do código-fonte — evita risco de quebrar triggers, policies RLS ou funções compartilhadas.
5. **Proibido commitar segredos:** `.env.local` nunca entra no Git.
6. **Atualizar este mapa a cada fase:** marcar os checkboxes `[x]` e registrar commit, contagem de arquivos e resultado do gate na seção **8. Diário de Execução**.

---

## 3. Escopo Fechado — O que FICA vs. O que SAI

### 3.1. Telas que FICAM (~18 destinos no total, contra 96 originais)

| Grupo no Menu | Tela | Rota | Papel no Atemporal Salon |
|---|---|---|---|
| **Atendimento** | Inbox | `/app/inbox` | Conversas de WhatsApp com equipe e IA |
| **Atendimento** | Radar | `/app/radar` | Conversas esfriando / em risco de ficar sem resposta |
| **Atendimento** | Respostas rápidas | `/app/templates` | Scripts salvos da equipe |
| **CRM** | Funis | `/app/kanban` (+ `/app/leads/[id]`, `/app/pipelines/[id]`) | Funil de atendimento/agendamento/retorno |
| **CRM** | Contatos | `/app/contacts` | Cadastro e histórico das clientes |
| **CRM** | Etapas do funil | `/app/settings/tenant/pipelines` | Configuração das colunas e vocabulário |
| **Agente de IA** | Agentes | `/app/ai/agents` | Prompts, personalidade e ferramentas da IA |
| **Agente de IA** | Follow-ups | `/app/ai/followups` | Retomada automática de conversas |
| **Agente de IA** | Conhecimento | `/app/ai/knowledge/sources` | Base RAG de serviços, preços e regras do salão |
| **Agente de IA** | Skills | `/app/ai/skills` | Ações executáveis pela IA (ex.: consultar Fresha) |
| **Agente de IA** | Credenciais | `/app/ai/credentials` | Chaves dos provedores de IA |
| **Agente de IA** | Provedores | `/app/ai/providers` | Escolha dos modelos por função |
| **Agente de IA** | Uso e orçamento | `/app/ai/usage` | Controle de consumo e teto de gasto da IA |
| **Canais** | Conexões | `/app/connections` (+ `/app/settings/tenant/whatsapp`, `/app/settings/canal-oficial`) | WhatsApp (WAHA / Meta) |
| **Canais** | Webhooks | `/app/webhooks` | Automações e integração com Fresha / n8n |
| **Análise** | Desempenho | `/app/metrics` | Painel único enxuto de métricas e conversão |
| **Configurações** | Essenciais da conta | `/app/settings`, `/app/settings/tenant`, `/app/team`, `/app/settings/profile`, `/app/settings/security`, `/app/settings/notifications`, `/app/settings/aplicativo` | Organização, equipe e conta pessoal |
| **Configurações** | Personalização & Integração | `/app/settings/tags`, `/app/settings/materiais`, `/app/settings/marca`, `/app/settings/aparencia`, `/app/settings/servidor-mcp-externo`, `/app/settings/api-tokens` | Etiquetas, mídias da IA, visual do salão e ponte MCP/API |

### 3.2. Módulos e Rotas que SAEM do Código-Fonte

| Bloco de Remoção | Rotas `app/app/*` a remover | Motivo |
|---|---|---|
| **Agenda & Lista de espera** | `agenda/`, `settings/tenant/agenda/` | Agenda oficial continua no Fresha |
| **Verticais de outros nichos** | `hotelaria/`, `settings/hotelaria/`, `honorarios/`, `ouvidoria/`, `comandas/`, `servicos/`, `faturamento/`, `settings/tenant/financeiro/` | Nichos externos (hotéis, advocacia, financeiro duplicado) |
| **E-commerce & Integrações externas** | `integrations/` (Nuvemshop, Feegow, Amigo, Loja Integrada, Yampi), `products/`, `integracao-dados/` | Sem uso no salão |
| **CRM B2B, Prospecção & Propostas** | `companies/`, `people/`, `imports/`, `prospecting/`, `proposals/`, `settings/tenant/proposals/`, `cadencias/`, `settings/cadencias/` | Venda B2B e e-mail outbound |
| **Tráfego Pago (Ads)** | `ads/`, `settings/meta-ads/` | Sem gestão de anúncios dentro do CRM. `settings/conversoes/` voltou em 22/12/2026: envia Lead (agendou) e Compra (compareceu) para a Meta |
| **Telefonia & Cold Call** | `calls/`, `cold-call/`, `settings/voip-trunk/` | Sem SIP/Asterisk/ligações frias |
| **Tarefas & Campanhas** | `tasks/`, `campaigns/` | Descartados na definição de escopo |
| **Excesso de Relatórios** | `analise/`, `activities/`, `vendas/`, `operacao/`, `audit/`, `painel/`, `settings/metas/` | Substituídos pelo painel único `/app/metrics` |
| **Telas secundárias de IA** | `ai/atendimento/`, `ai/cases/`, `ai/evolution/`, `ai/inbox/`, `ai/memory/`, `ai/proposals/`, `ai/routers/`, `ai/runs/` | Simplificação da área de IA (mantendo núcleo operacional) |
| **Revenda SaaS & Meta-config** | `settings/billing/`, `settings/organizacoes/`, `settings/modulos/`, `settings/recursos/`, `settings/atendimento/`, `settings/automacoes/`, `settings/followup-por-etapa/`, `settings/links-de-contato/`, `settings/atualizacao/`, `extensions/`, `lgpd/`, `ajuda/` | Recursos de revendedor multi-tenant / governança pesada |

---

## 4. Mapa de Execução em 7 Fases

### Fase 0 — Base, Ambiente e GitHub ✅
- [x] Clonar `DeskcommCRM` em `DeskcommCRM/` e instalar dependências (`pnpm install`)
- [x] Configurar Supabase Cloud, habilitar extensões e aplicar `supabase/baseline.sql` (261 tabelas)
- [x] Semear chaves criptográficas (`private.app_secrets`, VAPID) e criar admin **Atemporal Salon**
- [x] Configurar `origin` = `https://github.com/LucasLWCM/crm.git` e criar branch `feat/atemporal-enxuto`
- [x] Criar e versionar este mapa em `docs/PLAN_ATEMPORAL_ENXUTO.md`

---

### Fase 1 — Poda das Rotas de Interface (`app/app/*`) e Navegação (`lib/navigation/*`) ✅
**Objetivo:** eliminar imediatamente ~75 páginas/rotas não utilizadas e enxugar todo o menu lateral, hubs e paleta `⌘K`.

**Ações:**
- [x] Resolver os 5 pontos de acoplamento já mapeados:
  - `app/account-suspended/page.tsx`: desacoplados imports de `@/app/app/lgpd/...`.
  - `components/inbox/ConversationHeader.tsx`, `components/inbox/CRMSidePanel.tsx`, `components/kanban/LeadDossier.tsx`: removidos blocos de `TarefasDaDemanda` / `NovaTarefaDaConversa` / `TarefasDoNegocio` (+ exclusão dos 3 wrappers).
  - `app/app/settings/page.tsx`: removido bloco `agencia` que buscava `/app/settings/organizacoes` em `NAV_CATALOG`.
- [x] Remover 30 diretórios de `app/app/*`, 8 subpastas de `app/app/ai/*`, 15 subpastas de `app/app/settings/*` e 3 subpastas de `app/app/settings/tenant/*` (**410 arquivos removidos**).
- [x] Enxugar `lib/navigation/catalogo.ts` de **96 → 28 destinos** (apenas **12 itens na barra lateral**, removendo hubs desnecessários de `crm` e `analise`; `/app/crm` redireciona para `/app/kanban`).
- [x] Atualizar `lib/navigation/interface.ts` (`SIMPLIFICADA` sem `/app/agenda` e `/app/tasks`).
- [x] **Gate:** `NODE_OPTIONS=--max-old-space-size=8192 pnpm exec tsc --noEmit` = **0 erros** + rotas HTTP validadas em `localhost:3000`.
- [x] Commit + push na `feat/atemporal-enxuto`.

---

### Fase 2 — Limpeza Visual Interna e Polimento UI (`Auto AI CRM`) ✅
**Objetivo:** remover botões, abas, banners e ruído visual de recursos cortados que ainda aparecem *dentro* das telas mantidas, e aplicar a identidade **`Auto AI CRM`** (Atemporal Salon) com acesso rápido às configurações de IA.

**Ações:**
- [x] **Layout & Sidebar (`app/app/layout.tsx`, `components/shell/Sidebar.tsx`, `components/shell/BarraInferior.tsx`):**
  - Removidos `VoiceCallProvider`, `AssistenteFlutuante`, `FaixaDaCobranca`, `FaixaDeVersaoNova`, `AtualizacaoAgendadaBanner`, `AtualizacaoAgendadaModal`, `telefoniaEmUso`, `ContadorDeCasos`, `ContadorDeTarefas`, `VersionFooter` e link de Ajuda.
  - Barra móvel inferior ajustada para `/app/inbox`, `/app/kanban`, `/app/contacts`, `/app/metrics`, `/app/radar`.
- [x] **Inbox (`components/inbox/ConversationHeader.tsx`, `CRMSidePanel.tsx`, `lib/inbox/modulos-da-lateral.ts`, `abas-do-contato.ts`):**
  - Removidos `DialButton` (VoIP), `VideoCallButton` (Jitsi), `ItemReservarServico` / `ReservarServicoNaConversa` (Agenda), link morto `/app/agenda` ("Marcar compromisso"), e módulos laterais `tarefas`, `hospedagem`, `anuncio`, `perfil-enriquecido` e `pedidos` (+ estados mortos).
- [x] **Contatos, Funis & Radar (`app/app/contacts/[id]/_client.tsx`, `components/kanban/LeadDossier.tsx`, `app/app/radar/_components/RiskRadarList.tsx`):**
  - Removido `DialButton` da ficha de contato; removidos `PropostasDoNegocio` e `VendasDoNegocio` do dossiê; removidos links mortos de `/app/proposals/...` e `/app/agenda?compromisso=...` no Radar.
- [x] **Organização (`app/app/settings/tenant/page.tsx`):**
  - Removidos `Art15Form`, `AssistenteDaEmpresaForm` e `CatalogoDaEmpresaForm`.
- [x] **Identidade `Auto AI CRM` & IA acessível (`lib/branding.ts`, `components/branding/MarcaDoProduto.tsx`, `lib/navigation/catalogo.ts`):**
  - Marca padrão alterada para **`Auto AI CRM`** com emblema geométrico minimalista; `Credenciais` e `Provedores` promovidos para acesso em 1 clique na barra lateral (14 itens totais).
- [x] **Gate:** `tsc --noEmit` = **0 erros** (27s) + teste HTTP em `localhost:3000`.
- [x] Commit + push na `feat/atemporal-enxuto`.

---

### Fase 3 — Poda de Componentes Órfãos (`components/*`) e Hooks (`hooks/*`) ✅
**Objetivo:** apagar do repositório todos os componentes React e hooks que ficaram sem nenhum import após as Fases 1 e 2.

**Ações concluídas:**
- [x] Desacoplados os últimos 4 pontos residuais (`useInboundCallAlerts` em `AppShell.tsx`, `PainelDeChamadaDeVoz` em `settings/security/_client.tsx`, `PessoaDoContato`/`EmpresaDaProspeccao` em `contacts/[id]/_client.tsx`, `ContadorDeCasos` em `BarraInferior.tsx`).
- [x] Removidas **7 pastas de componentes** (`campaigns`, `campanhas`, `crm-b2b`, `funil`, `prospecting`, `relatorios`, `voice`), **9 pastas de hooks** (`ads`, `audit`, `cadencias`, `campanhas`, `calls`, `external-db`, `reports`, `tasks`, `voice`) e **15 arquivos órfãos** (**66 arquivos removidos**).
- [x] **Gate:** `tsc --noEmit` = **0 erros** + `pnpm build` = **sucesso completo** (`Compiled successfully in 87s`, 74/74 páginas geradas).
- [x] Commit + push na `feat/atemporal-enxuto`.

---

### Fase 4 — Poda Profunda de APIs (`app/api/v1/*`), Bibliotecas (`lib/*`), Crons e Arquivos Não-App ✅
**Objetivo:** reduzir drasticamente o tamanho do repositório, o número de endpoints e o tempo de build removendo backend morto e artefatos de desenvolvimento upstream.

**Ações concluídas:**
- [x] **Artefatos não-app da raiz (~113 MB):** removidas 7 pastas pesadas sem uso no produto (`evidence/`, `experiments/`, `asterisk/`, `loop/`, `plan/`, `tasks/`, `triagem/`). *(Mantida `curso/` apenas onde referenciada internamente por `lib/assistente-gerencial/manual-do-crm.ts`.)*
- [x] **APIs e Webhooks mortos:** removidas **29 pastas** em `app/api/v1/` (`ads`, `anuncios`, `audit`, `cadencias`, `calls`, `campaign-*`, `campaigns`, `cold-call`, `companies`, `company-people`, `conversions`, `external-db`, `financeiro`, `honorarios`, `hotelaria`, `imports`, `integrations` [amigo/feegow/nuvemshop], `operacao`, `people`, `plataformas-de-anuncio`, `proposals`, `prospecting`, `rastreio`, `reports`, `servicos`, `tabelas-de-valores`, `voice`, `voip`) + **7 webhooks mortos** (`cadencia-*`, `cobranca`, `loja-integrada`, `meta-lead-ads`, `nuvemshop`, `yampi`) + `app/onboarding/connect-nuvemshop`, `app/vitrine-agenda`, `workers/voice-agent`.
- [x] **Crons, Server Actions & Libs órfãs:** removidas **26 rotas de cron mortas** em `app/api/v1/cron/`, `app/actions/ouvidoria/`, 3 server actions de e-commerce e **5 libs órfãs** (`ajuda`, `cold-call`, `release`, `tabela-de-valores`, `traco-do-turno`) — total de **1.689 arquivos removidos** nesta fase.
- [x] **Gate:** build limpo (`.next` apagado) com `tsc --noEmit` = **0 erros** + `pnpm build` = **sucesso** (`Compiled in 77s`, TypeScript caiu de `150s → 114s` [-24%], static pages `74 → 65`).
- [x] Commit + push na `feat/atemporal-enxuto`.

---

### Fase 5 — WhatsApp Local (WAHA + Redis via Docker Desktop)
**Objetivo:** destravar a conexão do WhatsApp por QR Code no ambiente local.

**Ações:**
- [x] Instalar **WSL 2 (`v3.0.5.0`)** e **Docker Desktop (`v4.103.0` / Docker `29.10.2`)** no Windows.
- [x] Criar `docker-compose.waha.yml` mínimo (apenas `waha:latest-2026.11.1` NOWEB, `redis:7-alpine` e `srh`, sem Supabase local).
- [x] Gerar/sincronizar `WAHA_API_KEY`, `WAHA_API_KEY_SHA512`, `WAHA_HMAC_SECRET`, `SRH_TOKEN` e `UPSTASH_REDIS_REST_URL`/`TOKEN` apontando para os containers locais no `.env.local`.
- [x] Subir containers (`atemporal-waha` healthy `200 []`, `atemporal-redis` healthy, `atemporal-srh` online), reiniciar `pnpm dev` e iniciar `pnpm worker`.
- [ ] Conectar WhatsApp da Shirley por QR Code em `/app/connections` com **Modo de teste (`pre_go_live`)** ativado para o número de testes e validar atendimento/agendamento antes de liberar para geral.
- [ ] Depois de conectar, abrir a janela de **resposta** do número para 24h (`resposta_start_hour` 0, `resposta_end_hour` 24). O padrão é 7h–22h e segura até as 7h quem escreve de madrugada. A janela de disparo continua 7h–22h.

---

### Fase 6 — Inteligência, Identidade Atemporal Salon & Integração Fresha (Em andamento)
**Objetivo:** aplicar a paleta/logo oficial da Atemporal Salon, sincronizar diariamente preços/procedimentos do Fresha no Conhecimento do CRM e conectar a `fresha_api` via MCP para a IA agendar.

**Ações:**
- [x] **Identidade visual Atemporal Salon (`Auto AI CRM`):** extraída paleta real da logo (`#3c5132` verde oliva escuro, `#b4c3aa` sálvia claro no escuro, `#eefce2` creme sálvia), logo enviada ao Storage (`brand-logos`) e gravada em `organizations.settings.branding` + `platform_branding` + `MarcaDoProduto.tsx`.
- [x] **Sincronização diária automática Fresha → Conhecimento (RAG):**
  - `lib/fresha/sync-catalogo.ts`: busca `/profissionais` e `/servicos` no Fresha, gera documento Markdown estruturado em R$ com durações, profissionais e `nivel_preco_id`, faz upsert idempotente na fonte `"Catálogo de Serviços e Preços (Fresha)"` em `ai_knowledge_sources` + emite `knowledge_source.updated` (sem nunca apagar o catálogo anterior se os cookies expirarem).
  - Rotas `GET/POST /api/v1/cron/fresha-sync` (agendada diariamente às 08:00 UTC = 04:00 MS / 05:00 Brasília no `docker/scheduler/entrypoint.sh` e em `scripts/dev-crons.ts`), `GET/POST /api/v1/fresha/sync` e script `pnpm fresha:sync`.
  - **Teste ao vivo:** 17 serviços/preços e 8 profissionais sincronizados em `ai_knowledge_sources` (`id: 0b6d5426-4c4f-4bd0-b992-6d73e5290a98`).
- [x] **Servidor MCP nativo em `fresha_api/mcp_endpoint.py` (`POST /mcp`):**
  - 9 ferramentas Streamable HTTP JSON-RPC 2.0 (`fresha_listar_servicos`, `fresha_listar_profissionais`, `fresha_ver_horarios_livres` já com regras reais da Shirley de `analise/padrao_agenda_shirley.md`, `fresha_buscar_cliente`, `fresha_criar_cliente`, `fresha_agendar`, `fresha_remarcar`, `fresha_confirmar_ou_cancelar`, `fresha_lista_espera`), testadas ao vivo com `200 OK`.
- [x] Chave do provedor de IA (`openai`) já validada em `/app/ai/credentials` (`Chave do onboarding`).
- [x] Calibração da IA humanizada com base nas 10 conversas reais da Atemporal Salon (`scripts/seed-atemporal-ia.ts` / `pnpm atemporal:seed-ia`, zero PII):
  - Fonte de conhecimento #2: **"Políticas, Endereço e Regras de Atendimento — Atemporal Salon"** (endereço, política de acompanhantes R$ 50, regras de corte/tratamento/finalização/mega hair/coloração raiz/mechas + teste R$ 40 + sinal R$ 150, formas de pagamento, lista de espera, regras da agenda da Shirley e link Google Review).
  - Agente **`Ravena`** atualizado com versão `v1` draft (`openai/gpt-4.1-mini`, `temperature: 0.55`, `split_messages: true` em bolhas curtas de até 260 caracteres, `inbound_debounce_ms: 6000`, `image_vision_enabled: true`, 9 ferramentas enxutas de CRM economizando tokens e deixando 16 vagas livres para o MCP do Fresha, e as 2 fontes de conhecimento vinculadas).
  - 10 **Respostas rápidas** compartilhadas criadas em 2 grupos (`/ola`, `/dados`, `/endereco`, `/confirmacao`, `/espera`, `/acompanhantes`, `/mechas`, `/sinal`, `/feedback`, `/avaliacao`).
- [ ] Cadastrar o endpoint HTTPS do servidor MCP do Fresha em `/app/settings/servidor-mcp-externo` (quando subir túnel/VPS) e habilitar as 9 ferramentas do Fresha no agente `Ravena`.

---

### Fase 7 — Empacotamento e Deploy na VPS
**Objetivo:** publicar o fork enxuto em produção com HTTPS automático e alta confiabilidade.

**Ações:**
- [ ] Criar `docker-compose.atemporal.yml` enxuto para produção (Caddy/HTTPS + `app` + `worker` + `scheduler` + `waha` + `redis/srh`, sem Asterisk/WaCalls/serviços mortos).
- [ ] Validar build Docker local (`docker build`) do fork enxuto.
- [ ] Subir na VPS com domínio próprio, SSL, cron de backup e monitoramento de saúde.

---

## 5. Arquitetura de Agentes Autônomos (Como Trabalhar em Equipe)

Para executar cada fase com velocidade e segurança (ou delegar com subagentes), o trabalho se divide em **4 papéis claros**:

| Papel do Agente | Responsabilidade | Ferramentas / Escopo |
|---|---|---|
| **1. Arquiteto / Coordenador** | Mantém este mapa atualizado, define a ordem dos lotes, revisa diffs, decide em casos ambíguos e faz os commits/pushes | Planejamento + controle de qualidade |
| **2. Auditor de Dependências** *(read-only)* | Antes de cada poda, varre todos os imports/referências de um lote de pastas e devolve a lista exata de arquivos seguros vs. acoplados | Leitura / grep / AST |
| **3. Executor de Poda / UI** *(escrita)* | Executa a remoção de arquivos e ajustes cirúrgicos nos pontos de acoplamento listados pelo Auditor, em lotes independentes | Edição / remoção de arquivos |
| **4. Verificador / QA** | Roda `pnpm typecheck`, `pnpm build`, valida endpoints HTTP e testa as telas no navegador antes de aprovar o commit da fase | Build / testes / browser |

---

## 6. Checklist de Auditoria (Para Conferência por Outra IA)

Se você pedir para outra IA revisar o que foi feito em qualquer etapa, ela deve conferir:
1. `git log --oneline origin/main..HEAD` — cada fase está em commit próprio, sem alterações não relacionadas?
2. `git status` — há arquivos temporários ou `.env*` rastreados indevidamente?
3. `pnpm typecheck` — passa com **0 erros**?
4. `pnpm build` — conclui sem erro de módulo ausente ou rota quebrada?
5. Todas as rotas da seção **3.1** respondem sem 404/500 e não exibem links quebrados para rotas removidas na seção **3.2**?
6. O **Diário de Execução** abaixo reflete exatamente o último commit da branch?

---

## 7. Métricas de Enxugamento (Antes vs. Depois)

| Métrica | Base Original (`8ad92f68b9`) | Após Fase 1 | Após Fase 3 | Após Fase 4 |
|---|---:|---:|---:|---:|
| Telas em `NAV_CATALOG` | 96 | **28** (12 na sidebar) | **28** (14 na sidebar) | **28** (14 na sidebar) |
| Pastas em `app/app/` | 47 | **17** (-410 arquivos) | **17** | **17** |
| Pastas em `components/` | 37 | 37 | **30** (-66 arquivos) | **30** |
| Pastas em `app/api/v1/` | 79 | 79 | 79 | **50** (+ crons 58 → 32) |
| Pastas em `lib/` | 123 | 123 | 123 | **118** (-1.689 arquivos na Fase 4) |
| `tsc --noEmit` (produção) | — | **0 erros ✅** | **0 erros ✅** | **0 erros ✅** |
| `pnpm build` | — | — | **OK (87s / TS 150s) ✅** | **OK (77s / TS 114s) ✅** |

---

## 8. Diário de Execução

| Data | Fase | Commit | Resumo | Gate |
|---|---|---|---|---|
| 2026-12-21 | Fase 0 | `8ad92f68b9` | Base inicial do DeskcommCRM conectada ao Supabase Cloud (`Atemporal Salon`) e branch `feat/atemporal-enxuto` criada em `LucasLWCM/crm` | Servidor local `200`, Supabase `ok` |
| 2026-12-21 | Fase 0 | `b143ffee3e` | Adição deste mapa mestre (`docs/PLAN_ATEMPORAL_ENXUTO.md`) | — |
| 2026-12-21 | Fase 1 | `25b1cbbe41` | Removidos 410 arquivos (56 pastas de rotas + 3 wrappers), desacoplados 5 pontos e `NAV_CATALOG` reduzido de 96 para 28 destinos (12 na sidebar) | `tsc --noEmit`: 0 erros ✅ |
| 2026-12-21 | Fase 2 | `814d943c5b` | Limpeza visual interna (Layout, Sidebar, Inbox, Contatos, Funis, Radar, Organização), marca `Auto AI CRM` + acesso rápido de IA (`Credenciais` e `Provedores` na sidebar) | `tsc --noEmit`: 0 erros (27s) ✅ |
| 2026-12-21 | Fase 3 | `a939d43497` | Removidos 66 arquivos órfãos (7 pastas em `components/`, 9 em `hooks/`, 15 arquivos residuais) | `tsc --noEmit`: 0 erros + `pnpm build` OK (87s) ✅ |
| 2026-12-21 | Fase 4 | `fe417baf88` | Removidos 1.689 arquivos (~113 MB de pastas não-app + 29 APIs + 7 webhooks + 26 crons + 5 libs órfãs + `workers/voice-agent`) | `tsc --noEmit`: 0 erros + `pnpm build` limpo OK (77s / TS 114s) ✅ |
| 2026-12-21 | Fase 6 (parte 1) | `2f43c4452b` | Paleta/logo Atemporal Salon (`#3c5132` / `#b4c3aa`), sync diário automático Fresha → Conhecimento (`pnpm fresha:sync` + cron 08:00 UTC) e endpoint MCP em `fresha_api/mcp_endpoint.py` | Sync real (17 serviços, 8 profs) + MCP 200 OK + `tsc --noEmit` 0 erros ✅ |
| 2026-12-22 | Fase 6 (parte 2) | `eb7ac85c41` | IA humanizada calibrada pelas 10 conversas reais (`scripts/seed-atemporal-ia.ts`): Fonte #2 de Políticas/Endereço/Mechas, agente `Ravena` v1 draft (`gpt-4.1-mini`, bolhas curtas 260 chars, debounce 6s, 9 tools enxutas) e 10 Respostas Rápidas compartilhadas | Seed idempotente OK + `tsc --noEmit` 0 erros ✅ |
| 2026-12-22 | Fase 5 + 6 | `83aa10f24a` | Refino da `Ravena` (atendente virtual, agenda exclusiva Shirley, Pix/link sempre humano, `aviso_de_handoff` nativo) + `docker-compose.waha.yml` + WSL 2 + Docker Desktop + containers `waha`/`redis`/`srh` saudáveis + `pnpm worker` | `waha` healthy (`200 []`), `redis` healthy, `srh` online ✅ |
