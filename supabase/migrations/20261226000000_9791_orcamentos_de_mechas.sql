-- manifest: Tabela `orcamentos_de_mechas`: uma linha por cliente e dia de teste de mechas, com o andamento do orçamento (perguntado à equipe, conferido, enviado). É o que acumula os pendentes e liga a resposta da equipe à cliente certa.
--
-- O teste é da agenda da Fresha e não é copiado: a linha guarda o dia e o id da cliente lá, e nome,
-- telefone e horário voltam da agenda na hora de escrever.
--
-- Escrita só pelo cron (service_role). Leitura por quem é da organização.
-- Reaplicável: `if not exists`, `drop policy if exists`.

create table if not exists public.orcamentos_de_mechas (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  cliente_id text not null,
  dia date not null,
  status text not null default 'pendente'
    check (status in ('pendente', 'a_confirmar', 'enviando', 'enviado', 'dispensado', 'falhou')),
  orcamento text,
  rodada text,
  visto_ate timestamptz,
  perguntas text[] not null default '{}',
  contact_id uuid references public.contacts(id) on delete set null,
  conversation_id uuid references public.conversations(id) on delete set null,
  motivo text,
  mudou_em timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (organization_id, dia, cliente_id)
);

alter table public.orcamentos_de_mechas enable row level security;

drop policy if exists orcamentos_de_mechas_select on public.orcamentos_de_mechas;
create policy orcamentos_de_mechas_select on public.orcamentos_de_mechas
  for select to authenticated using (organization_id in (select public.fn_user_org_ids()));

revoke all on public.orcamentos_de_mechas from public, anon, authenticated;
grant select on public.orcamentos_de_mechas to authenticated;
grant select, insert, update, delete on public.orcamentos_de_mechas to service_role;
