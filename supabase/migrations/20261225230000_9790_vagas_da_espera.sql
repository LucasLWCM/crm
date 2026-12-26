-- manifest: Tabela `vagas_da_espera`: uma linha por pedido da lista de espera da Fresha, com as vagas da última leitura e a oferta em andamento. É o que permite saber que um horário ACABOU de vagar e chamar uma cliente por vez, sem repetir.
--
-- A lista e a agenda são da Fresha e não são copiadas: a linha guarda só o que a rotina viu e fez.
-- Nenhum nome nem telefone: a cliente é o `contact_id`, preenchido quando recebe a oferta.
--
-- Escrita só pelo cron (service_role). Leitura por quem é da organização.
-- Reaplicável: `if not exists`, `drop policy if exists`.

create table if not exists public.vagas_da_espera (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  espera_id text not null,
  status text not null default 'esperando' check (status in ('esperando', 'oferecida', 'encerrada')),
  livres text[] not null default '{}',
  abertas jsonb not null default '{}'::jsonb,
  dias_oferecidos text[] not null default '{}',
  oferta text,
  oferecida_em timestamptz,
  contact_id uuid references public.contacts(id) on delete set null,
  conversation_id uuid references public.conversations(id) on delete set null,
  motivo text,
  mudou_em timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (organization_id, espera_id)
);

alter table public.vagas_da_espera enable row level security;

drop policy if exists vagas_da_espera_select on public.vagas_da_espera;
create policy vagas_da_espera_select on public.vagas_da_espera
  for select to authenticated using (organization_id in (select public.fn_user_org_ids()));

revoke all on public.vagas_da_espera from public, anon, authenticated;
grant select on public.vagas_da_espera to authenticated;
grant select, insert, update, delete on public.vagas_da_espera to service_role;
