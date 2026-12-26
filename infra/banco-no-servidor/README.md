# Banco do CRM no servidor (Atemporal)

Quatro peças do Supabase (`db`, `auth`, `rest`, `storage`) e um gateway, em `/opt/banco`, fora da internet.
Depois da troca, o servidor é o banco de uso diário e o Supabase da nuvem guarda os backups cifrados.

| Arquivo | O que faz |
|---|---|
| `preparar.py` | gera o `.env` uma única vez |
| `copiar.sh` | refaz a cópia nuvem → servidor (uns 6 minutos); recusa rodar depois da troca |
| `conferir.sh` | compara linhas e estrutura dos dois lados |
| `backup.sh` | backup cifrado, aqui e no Supabase (bucket privado `backup-do-servidor`), relido e comparado |
| `testar_restauracao.sh` | baixa o backup da nuvem e restaura num banco descartável |

A `BACKUP_SENHA` precisa existir fora do servidor. Sem ela, nenhum backup abre.

## Ensaio de 25/12/2026

- Cópia: 294 tabelas, 30 arquivos idênticos, senhas de login iguais. Duas restrições diferem só em parênteses.
- Backup de 9,9 MB em 26 s; restauração a partir da nuvem em 31 s, com as mesmas 20.535 linhas.
- CRM de ensaio: 192 pedidos em 25 s, 8 ao mesmo tempo, sem erro; 1,4 GB de memória livre no pico.

## Troca (ainda não feita)

1. Guardar o `.env` do CRM. Parar `scheduler`, `worker`, `waha` e `app`, nesta ordem.
2. `copiar.sh`; só seguir com `conferir.sh` sem diferença de linhas.
3. No `.env` do CRM: URL pública do domínio, `SUPABASE_SERVER_URL=http://supabase-envoy:8000`, chaves novas,
   `SUPABASE_DB_URL` em `supabase-db`, sem `SUPABASE_DB_ADMIN_URL`, `SINGLE_SERVER_NETWORK=banco_crm`.
4. Subir com `docker-compose.single-server.yml` entre o `prod` e o `atemporal`. Conferir login, tela e envio.
5. Agendar o `backup.sh` diário, com aviso na Central quando falhar.

Voltar: `.env` antigo e subir sem o `single-server`. O que entrou depois da troca não vai junto para a nuvem.
