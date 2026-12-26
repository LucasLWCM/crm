#!/usr/bin/env bash
# Backup do banco do servidor: gera, cifra, guarda aqui e manda para o Supabase (Storage, pasta privada).
# Leva banco, arquivos, sessões do WhatsApp e os .env. Só a BACKUP_SENHA abre; ela precisa existir FORA
# deste servidor, senão o backup não serve no dia em que ele se perder.
set -euo pipefail
cd /opt/banco
umask 077
exec 9> .backup.lock; flock -n 9 || { echo "outro backup em curso"; exit 0; }
set -a; . ./.env; set +a
: "${BACKUP_SENHA:?falta BACKUP_SENHA no .env}"
MANTER=${MANTER:-14}
mkdir -p backups
nome="crm-$(date +%Y%m%d-%H%M%S).tar.enc"
T=$(mktemp -d /opt/banco/.backup.XXXXXX); trap 'rm -rf "$T"' EXIT

docker compose exec -T db pg_dump -U supabase_admin -d postgres -Fc -n public -n private -n auth -n storage > "$T/banco.dump"
docker compose exec -T db pg_restore -l < "$T/banco.dump" | grep -c 'TABLE DATA public' > "$T/tabelas"
[ "$(cat "$T/tabelas")" -gt 200 ] || { echo "dump incompleto" >&2; exit 1; }
docker run --rm -v banco_arquivos:/d:ro caddy:2-alpine tar cf - -C /d . > "$T/arquivos.tar"
docker run --rm -v crm_waha-data:/d:ro caddy:2-alpine tar cf - -C /d . > "$T/whatsapp.tar" || echo "aviso: sessões do WhatsApp mudaram durante a leitura"
cp /opt/crm/.env "$T/crm.env"; cp .env "$T/banco.env"
tar cf - -C "$T" . | gzip | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_SENHA -out "backups/.$nome"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_SENHA -in "backups/.$nome" | tar tzf - ./banco.dump > /dev/null
mv "backups/.$nome" "backups/$nome"
NOME="$nome" MANTER="$MANTER" python3 enviar_backup.py
ls -1t backups/crm-*.tar.enc | tail -n +$((MANTER + 1)) | xargs -r rm -f --
date -u +%FT%TZ > backups/.ultimo-ok
echo "ok: $nome $(du -h "backups/$nome" | cut -f1)"
