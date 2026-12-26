-- manifest: Tabela `ordens_do_gerente`: o que o número de gerência pediu pelo WhatsApp (ver a agenda, desmarcar, adiantar), com a prévia, o "sim" e o andamento por cliente.
--
-- Cada mensagem da gerência é lida uma vez: a linha única por mensagem é o que impede a mesma ordem de rodar em
-- dobro e o que diz à rotina dos orçamentos quais mensagens são dela (`ignorada`). `pedido` some quando a ordem
-- termina, porque pode citar o nome da cliente; `alvos` guarda só os ids da agenda.
--
-- Escrita só pelo cron (service_role). Leitura por quem é da organização.
-- Reaplicável: `if not exists`, `drop policy if exists`.

create table if not exists public.ordens_do_gerente (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  mensagem_id uuid not null references public.messages(id) on delete cascade,
  tipo text not null
    check (tipo in ('agenda', 'desmarcar', 'adiantar', 'reabrir', 'outro', 'ignorada', 'resposta')),
  status text not null
    check (status in ('incompleta', 'a_confirmar', 'executando', 'aguardando', 'feita', 'cancelada')),
  pedido jsonb,
  alvos jsonb not null default '[]',
  previas text[] not null default '{}',
  previa_em timestamptz,
  enviada_em timestamptz,
  conversation_id uuid references public.conversations(id) on delete set null,
  avisada_em timestamptz,
  para_dia date,
  para_hora text,
  mudou_em timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (organization_id, mensagem_id)
);

create index if not exists ordens_do_gerente_abertas_idx on public.ordens_do_gerente (organization_id, status)
  where status in ('incompleta', 'a_confirmar', 'executando', 'aguardando');

alter table public.ordens_do_gerente enable row level security;

drop policy if exists ordens_do_gerente_select on public.ordens_do_gerente;
create policy ordens_do_gerente_select on public.ordens_do_gerente
  for select to authenticated using (organization_id in (select public.fn_user_org_ids()));

revoke all on public.ordens_do_gerente from public, anon, authenticated;
grant select on public.ordens_do_gerente to authenticated;
grant select, insert, update, delete on public.ordens_do_gerente to service_role;
