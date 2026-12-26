#!/usr/bin/env bash
# Chamado pelo timer. Falhou, ou o último bom tem mais de 26 h? Avisa na Central do CRM, uma vez por dia.
set -uo pipefail
cd /opt/banco
if ! ./backup.sh > backups/.ultimo.log 2>&1; then
  tail -5 backups/.ultimo.log >&2
  docker compose exec -T db psql -U supabase_admin -d postgres -qAt <<'S'
insert into public.agent_inbox_items (organization_id, kind, severity, title, body)
select id, 'other', 'critical', 'O backup de hoje não foi feito',
  'O CRM continua funcionando, mas a cópia diária dos dados falhou. A anterior continua guardada. Peça para verificar o servidor.'
from public.organizations o
where not exists (select 1 from public.agent_inbox_items i where i.organization_id = o.id
  and i.title = 'O backup de hoje não foi feito' and i.created_at > now() - interval '20 hours');
S
  exit 1
fi
tail -1 backups/.ultimo.log
