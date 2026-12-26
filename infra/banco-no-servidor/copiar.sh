#!/usr/bin/env bash
# Nuvem → banco do servidor. Pode rodar quantas vezes for preciso ANTES da troca: refaz a cópia do zero.
# A nuvem só é lida. Depois da troca este script se recusa a rodar: apagaria dados vivos.
set -euo pipefail
cd /opt/banco
umask 077
if grep -qE '^SUPABASE_DB_(ADMIN_)?URL=.*supabase-db' /opt/crm/.env; then
  echo "RECUSADO: o CRM já usa este banco." >&2; exit 1
fi
set -a; . ./.env; set +a
export ORIGEM="$NUVEM_DB_URL"
T=$(mktemp -d /opt/banco/.copia.XXXXXX); trap 'rm -rf "$T"' EXIT
db() { docker compose exec -T -e ORIGEM db "$@"; }
aqui() { db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
la() { db sh -c 'exec psql "$ORIGEM" -v ON_ERROR_STOP=1 -qAt "$@"' sh "$@"; }

echo "1/5 lendo a nuvem"
# REUSAR=1 repete a cópia com a última leitura (só para ensaio): ler a nuvem leva uns 4 minutos.
if [ "${REUSAR:-0}" = 1 ]; then cp .ultima-leitura.dump "$T/dados.dump"
else db sh -c 'exec pg_dump "$ORIGEM" -Fc -n public -n private' > "$T/dados.dump"; cp "$T/dados.dump" .ultima-leitura.dump; fi
la > "$T/politicas.sql" <<'S'
select format('drop policy if exists %I on storage.%I; create policy %I on storage.%I as %s for %s to %s%s%s;',
  policyname, tablename, policyname, tablename, permissive, cmd,
  (select string_agg(quote_ident(r), ',') from unnest(roles) r),
  coalesce(' using (' || qual || ')', ''), coalesce(' with check (' || with_check || ')', ''))
from pg_policies where schemaname = 'storage';
S

echo "2/5 login e definições dos arquivos"
aqui <<'S'
set client_min_messages = warning;
drop schema if exists public cascade;
drop schema if exists private cascade;
create schema public authorization pg_database_owner;
create extension if not exists vector schema public;
create extension if not exists citext schema public;
create extension if not exists pg_trgm schema public;
create extension if not exists unaccent schema public;
S
colunas="select column_name from information_schema.columns where table_schema=:'s' and table_name=:'t' and is_generated='NEVER' order by 1"
for alvo in auth.users auth.identities auth.mfa_factors storage.buckets; do
  s=${alvo%.*}; t=${alvo#*.}
  echo "$colunas" | la -v s="$s" -v t="$t" | sort > "$T/a"
  echo "$colunas" | aqui -v s="$s" -v t="$t" | sort > "$T/b"
  so_la=$(comm -23 "$T/a" "$T/b" | paste -sd,); [ -z "$so_la" ] || echo "  aviso: $alvo tem na nuvem e não aqui: $so_la"
  c=$(comm -12 "$T/a" "$T/b" | sed 's/.*/"&"/' | paste -sd,)
  # O bucket dos backups é da nuvem: não faz parte do CRM.
  filtro=""; [ "$alvo" = storage.buckets ] && filtro="where id <> 'backup-do-servidor'"
  la -c "copy (select $c from $alvo $filtro) to stdout" > "$T/linhas"
  { echo "begin; set local session_replication_role = replica;"
    [ "$alvo" = storage.buckets ] && echo "delete from storage.objects;"
    echo "delete from $alvo; copy $alvo ($c) from stdin;"; cat "$T/linhas"; echo '\.'; echo "commit;"; } | aqui
done

echo "3/5 dados do CRM"
db sh -c 'cat > /tmp/dados.dump' < "$T/dados.dump"
db pg_restore -l /tmp/dados.dump | grep -vE ' SCHEMA - public | COMMENT - SCHEMA public ' > "$T/lista"
db sh -c 'cat > /tmp/lista' < "$T/lista"
# pg_attver: marca interna do Postgres da nuvem em cada coluna; o Postgres comum não a conhece.
db pg_restore -L /tmp/lista -f - /tmp/dados.dump | sed -E '/^ALTER TABLE ONLY [^ ]+ ALTER COLUMN [^ ]+ SET \(pg_attver=[0-9]+\);$/d' > "$T/dados.sql"
aqui -o /dev/null < "$T/dados.sql"
db rm -f /tmp/dados.dump /tmp/lista
aqui < "$T/politicas.sql"
aqui <<'S'
alter role authenticator set "pgrst.db_pre_request" = 'public.fn_pgrst_recusar_replay_do_gateway';
alter role authenticator set statement_timeout = '8s';
alter role authenticator set lock_timeout = '4s';
alter role authenticated set statement_timeout = '8s';
alter role authenticated set lock_timeout = '4s';
alter role anon set statement_timeout = '3s';
alter role postgres set search_path = public, extensions;
notify pgrst, 'reload config';
notify pgrst, 'reload schema';
analyze;
S

echo "4/5 arquivos"
la -c "select json_build_object('b',bucket_id,'n',name,'t',metadata->>'mimetype','c',metadata->>'cacheControl','z',(metadata->>'size')::bigint) from storage.objects where bucket_id <> 'backup-do-servidor'" > "$T/objetos"
OBJETOS="$T/objetos" python3 copiar_arquivos.py

echo "5/5 conferência"
./conferir.sh
