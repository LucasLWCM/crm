#!/usr/bin/env bash
# A troca: para o CRM, refaz a cópia, confere, aponta o CRM para o banco do servidor e religa.
# Falhou antes de o WhatsApp religar? Volta sozinho para a nuvem, que não recebeu nem perdeu nada.
set -Eeuo pipefail
umask 077
cd /opt/crm
grep -qE '^SUPABASE_DB_URL=.*supabase-db' .env && { echo "a troca já foi feita"; exit 1; }
ANTIGO="docker compose -f docker-compose.prod.yml -f docker-compose.atemporal.yml --env-file .env"
NOVO="docker compose -f docker-compose.prod.yml -f docker-compose.single-server.yml -f docker-compose.atemporal.yml --env-file .env"
passo() { echo "$(date +%T) $*"; }
voltar() {
  trap - ERR; passo "FALHOU na linha $1: voltando para a nuvem"
  [ -f .env.nuvem ] && cp -p .env.nuvem .env
  $ANTIGO up -d --no-build app caddy worker scheduler waha 2>&1 | tail -5
  exit 1
}
trap 'voltar $LINENO' ERR
cp -p .env .env.nuvem

passo "parando o CRM"
$ANTIGO stop scheduler 2>&1 | tail -1
sleep 55   # a rodada de lembretes dura até 50 s; assim nenhuma mensagem fica pela metade
$ANTIGO stop waha worker app 2>&1 | tail -1

passo "cópia final"
( cd /opt/banco && ./copiar.sh ) || [ $? = 10 ]
( cd /opt/banco && ./conferir.sh ) > /opt/banco/conferencia-final.txt 2>&1 || true
grep -q 'itens comparados' /opt/banco/conferencia-final.txt
if grep -E '^[<>]' /opt/banco/conferencia-final.txt | grep -v 'restricoes = '; then false; fi
head -1 /opt/banco/conferencia-final.txt

passo "apontando para o banco do servidor"
python3 - <<'P'
import re, shlex
def ler(p):
    r = {}
    for l in open(p, encoding="utf8"):
        if "=" in l and not l.startswith("#"):
            k, v = l.rstrip("\n").split("=", 1)
            r[k] = "".join(shlex.split(v))
    return r
b = ler("/opt/banco/.env")
novo = {
    "NEXT_PUBLIC_SUPABASE_URL": b["SITE_URL"],
    "NEXT_PUBLIC_SUPABASE_ANON_KEY": b["ANON_KEY"],
    "SUPABASE_SERVICE_ROLE_KEY": b["SERVICE_ROLE_KEY"],
    "SUPABASE_SERVER_URL": "http://supabase-envoy:8000",
    "SUPABASE_DB_URL": f"postgresql://postgres:{b['POSTGRES_PASSWORD']}@supabase-db:5432/postgres",
    "SUPABASE_DB_ADMIN_URL": "",
    "SINGLE_SERVER_NETWORK": "banco_crm",
    # Sem -f, o compose já usa os três arquivos certos.
    "COMPOSE_FILE": "docker-compose.prod.yml:docker-compose.single-server.yml:docker-compose.atemporal.yml",
}
linhas = [l for l in open("/opt/crm/.env", encoding="utf8").read().splitlines() if l.split("=", 1)[0] not in novo]
open("/opt/crm/.env", "w", encoding="utf8").write("\n".join(linhas + [f"{k}={v}" for k, v in novo.items()]) + "\n")
P
$NOVO config -q
$NOVO up -d --no-build app caddy 2>&1 | tail -3

passo "conferindo o CRM"
DOMINIO=$(sed -n 's/^DOMAIN=//p' .env)
codigo() { curl -s -o /dev/null -m 15 -w '%{http_code}' "$@" || true; }
ok=0
for _ in $(seq 1 40); do
  [ "$(codigo "https://$DOMINIO/app")" = 307 ] && [ "$(codigo "https://$DOMINIO/login")" = 200 ] && { ok=1; break; }
  sleep 3
done
[ $ok = 1 ]
[ "$(codigo "https://$DOMINIO/rest/v1/contacts")" = 401 ]
ANON=$(sed -n 's/^NEXT_PUBLIC_SUPABASE_ANON_KEY=//p' .env)
[ "$(printf 'header="apikey: %s"\n' "$ANON" | codigo -K - "https://$DOMINIO/auth/v1/health")" = 200 ]

passo "religando robô, rotinas e WhatsApp"
$NOVO up -d --no-build worker 2>&1 | tail -1
sleep 12
[ "$(docker inspect crm-worker-1 -f '{{.State.Running}} {{.RestartCount}}')" = "true 0" ]
trap - ERR
$NOVO up -d --no-build scheduler waha 2>&1 | tail -2
passo "TROCA FEITA"
