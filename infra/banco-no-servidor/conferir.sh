#!/usr/bin/env bash
# Compara o banco do servidor com a nuvem: linhas de cada tabela e estrutura. Só leitura dos dois lados.
set -euo pipefail
cd /opt/banco
umask 077
set -a; . ./.env; set +a
export ORIGEM="$NUVEM_DB_URL"
T=$(mktemp -d /opt/banco/.confere.XXXXXX); trap 'rm -rf "$T"' EXIT
cat > "$T/q.sql" <<'S'
select 'linhas ' || n.nspname || '.' || c.relname, (xpath('/row/c/text()', query_to_xml(format('select count(*) c from %I.%I x where coalesce(to_jsonb(x)->>''bucket_id'', '''') <> ''backup-do-servidor'' and not (%L = ''buckets'' and to_jsonb(x)->>''id'' = ''backup-do-servidor'')', n.nspname, c.relname, c.relname), false, true, '')))[1]::text
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'r' and (n.nspname in ('public','private') or (n.nspname || '.' || c.relname) in ('auth.users','auth.identities','auth.mfa_factors','storage.buckets','storage.objects'))
union all select 'colunas', md5(string_agg(table_name || column_name || udt_name || is_nullable || coalesce(column_default,''), ',' order by table_name collate "C", column_name collate "C")) from information_schema.columns where table_schema = 'public'
union all select 'indices', count(*) || ' ' || md5(string_agg(indexdef, ',' order by indexname collate "C")) from pg_indexes where schemaname = 'public'
union all select 'politicas ' || schemaname, count(*) || ' ' || md5(string_agg(tablename || policyname || cmd || roles::text || coalesce(qual,'') || coalesce(with_check,''), ',' order by tablename collate "C", policyname collate "C")) from pg_policies where schemaname in ('public','storage') group by schemaname
union all select 'rls ligado', count(*)::text from pg_class where relnamespace = 'public'::regnamespace and relrowsecurity
union all select 'restricoes', count(*) || ' ' || md5(string_agg(conname || pg_get_constraintdef(oid), ',' order by conname collate "C", conrelid::regclass::text collate "C")) from pg_constraint where connamespace = 'public'::regnamespace
union all select 'gatilhos', count(*) || ' ' || md5(string_agg(pg_get_triggerdef(t.oid) || tgenabled::text, ',' order by c.relname collate "C", tgname collate "C")) from pg_trigger t join pg_class c on c.oid = tgrelid where relnamespace = 'public'::regnamespace and not tgisinternal
union all select 'funcoes', count(*) || ' ' || md5(string_agg(pg_get_functiondef(p.oid), ',' order by p.oid::regprocedure::text collate "C")) from pg_proc p where pronamespace = 'public'::regnamespace and prokind in ('f','p') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
union all select 'permissoes tabelas', md5(string_agg(x, ',' order by x collate "C")) from (select c.relname || ':' || a.grantee::regrole::text || ':' || a.privilege_type x from pg_class c, aclexplode(c.relacl) a where relnamespace = 'public'::regnamespace and a.grantee <> 0 and a.grantee::regrole::text in ('anon','authenticated','service_role')) s
union all select 'permissoes funcoes', md5(string_agg(x, ',' order by x collate "C")) from (select p.oid::regprocedure::text || ':' || a.grantee::regrole::text x from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where pronamespace = 'public'::regnamespace and a.grantee <> 0 and a.grantee::regrole::text in ('anon','authenticated','service_role')
  and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')) s
union all select 'funcoes publicas', count(*)::text from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where pronamespace = 'public'::regnamespace and a.grantee = 0 and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
union all select 'sequencia ' || sequencename, coalesce(last_value,0)::text from pg_sequences where schemaname = 'public'
order by 1;
S
docker compose exec -T -e ORIGEM db sh -c 'exec psql "$ORIGEM" -v ON_ERROR_STOP=1 -qAt -F" = "' < <(echo 'set search_path=public,extensions;'; cat "$T/q.sql") > "$T/nuvem" &
p=$!
docker compose exec -T db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -qAt -F' = ' < <(echo 'set search_path=public,extensions;'; cat "$T/q.sql") > "$T/aqui"
wait $p
[ "$(wc -l < "$T/nuvem")" -gt 200 ] || { echo "a leitura da nuvem veio incompleta" >&2; exit 1; }
echo "  itens comparados: $(wc -l < "$T/nuvem"); linhas na nuvem: $(awk -F' = ' '/^linhas/{s+=$2}END{print s}' "$T/nuvem"); aqui: $(awk -F' = ' '/^linhas/{s+=$2}END{print s}' "$T/aqui")"
if diff "$T/nuvem" "$T/aqui" > "$T/d"; then echo "  IGUAL em tudo"; else echo "  diferenças (< nuvem, > servidor):"; cat "$T/d"; exit 10; fi
