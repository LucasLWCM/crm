#!/usr/bin/env bash
# Baixa o backup mais novo DA NUVEM, abre e restaura num banco descartável. Não toca no banco em uso.
set -euo pipefail
cd /opt/banco
umask 077
set -a; . ./.env; set +a
T=$(mktemp -d /opt/banco/.restauro.XXXXXX)
trap 'rm -rf "$T"; docker compose exec -T db sh -c "rm -f /tmp/r.dump /tmp/r.lista; psql -U supabase_admin -d postgres -qc \"drop database if exists teste_restauro\"" 2>/dev/null' EXIT
NOME="${1:-$(ls -1t backups/crm-*.tar.enc | head -1 | xargs basename)}"
printf 'header = "apikey: %s"\nheader = "Authorization: Bearer %s"\n' "$NUVEM_SERVICE_KEY" "$NUVEM_SERVICE_KEY" |
  curl -fsS -m 300 -K - -o "$T/b.enc" "$NUVEM_URL/storage/v1/object/authenticated/backup-do-servidor/$NOME"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_SENHA -in "$T/b.enc" | tar xzf - -C "$T"
db() { docker compose exec -T db "$@"; }
db psql -U supabase_admin -d postgres -qc "drop database if exists teste_restauro" -qc "create database teste_restauro template template0"
db psql -U supabase_admin -d teste_restauro -v ON_ERROR_STOP=1 -qc "set client_min_messages=warning; drop schema public cascade; create schema public authorization pg_database_owner; create schema extensions; create extension vector schema public; create extension citext schema public; create extension pg_trgm schema public; create extension unaccent schema public; create extension pgcrypto schema extensions; create extension \"uuid-ossp\" schema extensions;"
db sh -c 'cat > /tmp/r.dump' < "$T/banco.dump"
db pg_restore -l /tmp/r.dump | grep -vE ' SCHEMA - public | COMMENT - SCHEMA public ' > "$T/lista"
db sh -c 'cat > /tmp/r.lista' < "$T/lista"
db pg_restore -U supabase_admin -d teste_restauro --exit-on-error -L /tmp/r.lista /tmp/r.dump
conta="select count(*) || ' tabelas, ' || sum((xpath('/row/c/text()', query_to_xml(format('select count(*) c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::bigint) || ' linhas' from pg_class c join pg_namespace n on n.oid=c.relnamespace where relkind='r' and nspname in ('public','private','auth','storage')"
echo "restaurado: $(db psql -U supabase_admin -d teste_restauro -qAtc "$conta")"
echo "em uso:     $(db psql -U supabase_admin -d postgres -qAtc "$conta")"
echo "arquivos no backup: $(tar tf "$T/arquivos.tar" | grep -vc '/$'); sessões do WhatsApp: $(tar tf "$T/whatsapp.tar" | grep -vc '/$')"
