# Fresha API (não oficial)

Acesso à agenda da Fresha por API: listar, criar, remarcar, confirmar, marcar ausência e cancelar agendamentos.

A Fresha não tem API pública. Este pacote usa as mesmas chamadas que o painel `partners.fresha.com` faz, descobertas por engenharia reversa em 22/11/2026. **A Fresha pode mudar essas chamadas sem aviso.** Se algo parar de funcionar, rode a captura de novo.

## Arquivos

| Arquivo | Para quê |
|---|---|
| `.env` | Cookies da Fresha e chave do servidor. **Não compartilhe.** |
| `.env.example` | Modelo do `.env` sem os segredos |
| `config.py` | Lê o `.env` e monta a sessão autenticada |
| `client.py` | Funções em Python (use estas) |
| `server.py` | Servidor HTTP para outros sistemas |
| `_leitura.py`, `_gestao.py` | Chamadas brutas geradas pela captura |
| `_espera.py` | Chamadas da lista de espera |

## Login (cookies)

A API usa dois cookies do painel: `fresha_partners_session` e `fhsid`. O navegador os guarda por **25 dias**, mas a Fresha pode aceitá-los por mais tempo: os de 22/11/2026 ainda funcionavam em 21/12/2026 (29 dias). O limite real não é conhecido, então o sistema precisa tratar o erro 503 abaixo. Não precisa deixar navegador aberto.

Quando vencerem, as chamadas respondem **503 `sessao_fresha_expirada`**. Para renovar:

1. Faça login em `https://partners.fresha.com` no Chrome.
2. Aperte F12 → aba **Application** → **Cookies** → `https://partners.fresha.com`.
3. Copie os valores de `fresha_partners_session` e `fhsid` para o `.env`. No servidor, use `FRESHA_PARTNERS_SESSION` e `FRESHA_FHSID` no `.env` principal do CRM.
4. Reinicie o servidor.

Dica: chame `GET /saude` uma vez por dia (pelo n8n, por exemplo) e mande um alerta se der 503.

## Rodar o servidor

Ela sobe junto com o CRM (`pnpm dev:tudo` no computador, `docker-compose.prod.yml` no servidor). Para rodar só ela, da pasta `DeskcommCRM`:

```powershell
python -m fresha_api.server
```

Documentação interativa, onde dá para testar cada rota: http://127.0.0.1:8000/docs

Toda chamada precisa do cabeçalho `X-API-Key` com o valor de `API_KEY` do `.env`.

Por padrão o servidor só aceita chamadas do próprio computador (`HOST=127.0.0.1`). Para outro sistema na internet chamar (n8n na nuvem, por exemplo), ele precisa rodar num servidor ou ser exposto com um túnel (Cloudflare Tunnel, ngrok). Nesse caso, use HTTPS.

## Rotas

| Método | Rota | O que faz |
|---|---|---|
| GET | `/saude` | Confere se os cookies valem |
| GET | `/profissionais` | Lista profissionais (`id`, `fullName`) |
| GET | `/servicos` | Lista serviços oferecidos às clientes (`?internos=true` traz todos) com `pricingLevels` (id, duração, preço) |
| GET | `/clientes?busca=Maria` | Busca clientes |
| POST | `/clientes` | Cria cliente |
| GET | `/agendamentos?inicio=2026-11-24&fim=2026-11-30` | Agenda (sem cancelados), até 31 dias |
| GET | `/visitas?inicio=2026-11-24&fim=2026-11-30` | Agenda resumida que move o funil do CRM: status e preço, sem nome |
| GET | `/agendamentos/{id}` | Detalhe de um agendamento |
| POST | `/agendamentos` | Cria agendamento |
| PATCH | `/agendamentos/{id}/horario` | Remarca |
| POST | `/agendamentos/{id}/status` | Muda status |
| POST | `/agendamentos/{id}/cancelar` | Cancela |
| GET | `/lista-espera?status=esperando&profissional_id=2715506` | Lista de espera. `status`: `esperando`, `agendada` ou `vencida`. Filtros opcionais: `profissional_id`, `inicio`, `fim` |
| POST | `/lista-espera` | Inclui cliente na lista de espera |
| DELETE | `/lista-espera/{id}` | Remove da lista de espera |
| GET | `/motivos-cancelamento` | Motivos de cancelamento |
| GET | `/status` | Status disponíveis, incluindo os personalizados |

### Exemplos

Criar agendamento. `nivel_preco_id` é o `pricingLevels[].id` do serviço em `/servicos`. Corte de cabelo = `15409518`.

```json
POST /agendamentos
{ "cliente_id": "311595826", "nivel_preco_id": "15409518",
  "profissional_id": "2715506", "data": "2026-11-24", "hora": "17:50" }
```

Remarcar:

```json
PATCH /agendamentos/1355514638/horario
{ "data": "2026-11-24", "hora": "18:10", "avisar_cliente": false }
```

Mudar status. Aceita `confirmado`, `nao_confirmado`, `ausencia` e `concluido`. Os status personalizados (`2173621` = Aguardando, `2173622` = Iniciado) **não funcionam** por esta rota: a Fresha recusa (testado em 11/12/2026). Eles usam outra chamada, que ainda não foi capturada.

```json
POST /agendamentos/1355514638/status
{ "status": "confirmado" }
```

Cancelar:

```json
POST /agendamentos/1355514638/cancelar
{ "motivo_id": "3338472", "avisar_cliente": true }
```

Incluir na lista de espera:

```json
POST /lista-espera
{ "cliente_id": "311595826", "niveis_preco_ids": ["15409518"], "profissional_id": "2715506",
  "periodos": [{ "data_inicio": "2027-01-12", "data_fim": "2027-01-14", "hora_inicio": "13:00", "hora_fim": "18:00" }],
  "observacao": "Prefere à tarde" }
```

- `profissional_id` é obrigatório. WhatsApp da Shirley: enviar sempre `2715506`. Outro WhatsApp: perguntar a profissional e enviar o id de `/profissionais`, ou `"qualquer"` se a cliente não tiver preferência.
- Sem `hora_inicio` e `hora_fim`, vale qualquer horário. Pode enviar vários períodos.

Em PowerShell:

```powershell
$h = @{ "X-API-Key" = "<sua API_KEY>" }
Invoke-RestMethod "http://127.0.0.1:8000/agendamentos?inicio=2026-11-24" -Headers $h
```

## Usar direto em Python

```python
import fresha_api as fresha

fresha.list_appointments("2026-11-24", "2026-11-24")
fresha.book_appointment("311595826", "15409518", "2715506", "2026-11-24", "17:50")
fresha.reschedule("1355514638", "2026-11-24", "18:10")
fresha.set_status("1355514638", "confirmado")
fresha.cancel("1355514638", reason_id="3338472")
```

## Agenda para a IA (`POST /mcp`)

O CRM usa esta entrada. As regras de horário da Shirley ficam em `agenda.py`, e a consulta de vagas, o agendamento e a remarcação usam a mesma regra.

- Só a agenda da Shirley é automática. Outra profissional vai para a equipe.
- Nenhum serviço começa dentro de um bloqueio. Um corte pode começar antes e atravessar o início dele, como já acontece no salão. Serviço longo da Shirley (mais de 90 min) não atravessa bloqueio, só o almoço.
- A cliente é identificada pelo cabeçalho `X-Deskcomm-Contato-Telefone`, que o CRM preenche. Sem ele, a IA não vê nem altera agendamento de ninguém.
- Serviços internos (nome com "modelo" ou "diária") e "Corte Masculino" (mesmo preço do Corte de cabelo) ficam fora da lista e não podem ser agendados. Mude em `FRESHA_SERVICOS_INTERNOS`.
- Antes de cadastrar, a API procura a cliente pelo telefone e pelo nome completo. O nascimento vai para o cadastro da Fresha.
- Agendar vem primeiro: só o nome é obrigatório. Celular do WhatsApp sem o nono dígito é salvo com ele; se a Fresha recusar, tenta sem o e-mail e depois sem o telefone. Nascimento inválido fica de fora.
- Mesmo nome completo em outro telefone não impede: cria outro cadastro e avisa a IA; juntar os dois é tarefa da equipe.
- Cadastro salvo sem telefone fica ligado à conversa por `FRESHA_DADOS_DIR/cadastros_sem_telefone.json` (volume `/dados` no Docker). Tem nome e telefone: apague a linha dela se a cliente pedir exclusão de dados.
- As rotas REST acima **não** aplicam essas regras: servem para uso da equipe.

Testes, sem tocar na Fresha (rodar da pasta acima desta):

```
python -m unittest discover -s fresha_api/tests -t .
```

## Limites conhecidos

- **Ausência** só é aceita para agendamentos de hoje ou do passado. A Fresha recusa para datas futuras.
- **Remarcar** só funciona para agendamentos com um serviço.
- **Cancelar** avisa a cliente por padrão (`avisar_cliente: true`).
- **Agenda** não traz agendamentos cancelados. Logo depois de cancelar, o agendamento pode continuar aparecendo por alguns segundos.
- **Status personalizados** (Aguardando, Iniciado) não são suportados.
- **Lista de espera automática:** em 21/12/2026 a conta estava no modo automático, por ordem de chegada. Nesse modo a própria Fresha oferece a vaga à cliente quando abre horário. **Decisão de 21/12/2026: os dois avisam, a Fresha e o CRM (WhatsApp).** Por isso, o CRM deve:
  - antes de avisar, conferir em `GET /lista-espera` se a cliente ainda está `esperando`;
  - antes de agendar, conferir em `GET /agendamentos` se ela já não marcou pelo aviso da Fresha e se o horário continua livre;
  - depois de agendar, remover a cliente com `DELETE /lista-espera/{id}`, para a Fresha parar de oferecer vagas.
- **Horários da lista de espera** (`availableTimeSlots`) são os livres para a Fresha, de 15 em 15 minutos. Não seguem as regras da agenda da Shirley (almoço, corte a cada 30 minutos).
- **Versão do painel:** o código envia `2.8.13785`. Em 11/12/2026 o painel já estava na `2.8.15221`. Leituras e escritas foram testadas de novo em 21/12/2026 e continuavam funcionando.
- **IDs fixos:** conta `1089379`, unidade `1148642`, fuso `America/Campo_Grande`. Ajuste no `.env` se mudar.
- **Uso moderado:** chamadas em excesso podem chamar a atenção da Fresha e levar a bloqueio.
