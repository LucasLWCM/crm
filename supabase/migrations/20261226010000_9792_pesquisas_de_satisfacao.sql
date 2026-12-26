-- manifest: Tabela `pesquisas_de_satisfacao`: uma linha por cliente e dia de atendimento, com o andamento da pesquisa (a enviar, enviada, elogiou, equipe). É o que espaça os envios, liga a resposta à pergunta e impede pedir a avaliação do Google duas vezes.
--
-- Quem foi atendida é da agenda da Fresha. O telefone não é copiado; o primeiro nome fica só enquanto a
-- pesquisa está aberta e é apagado ao encerrar.
--
-- Escrita só pelo cron (service_role). Leitura por quem é da organização.
-- Reaplicável: `if not exists`, `drop policy if exists`.

create table if not exists public.pesquisas_de_satisfacao (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  dia date not null,
  cliente_id text not null,
  numero text not null check (numero in ('shirley', 'salao')),
  nome text not null default '',
  profissionais text[] not null default '{}',
  status text not null default 'a_enviar'
    check (status in ('a_enviar', 'enviada', 'elogiou', 'equipe', 'outro_assunto', 'sem_resposta', 'pulada', 'falhou')),
  motivo text,
  enviada_em timestamptz,
  visto_ate timestamptz,
  silencio_ate timestamptz,
  google_em timestamptz,
  contact_id uuid references public.contacts(id) on delete set null,
  conversation_id uuid references public.conversations(id) on delete set null,
  mudou_em timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (organization_id, dia, cliente_id)
);

create index if not exists idx_pesquisas_de_satisfacao_abertas
  on public.pesquisas_de_satisfacao (organization_id, status) where status in ('a_enviar', 'enviada');

alter table public.pesquisas_de_satisfacao enable row level security;

drop policy if exists pesquisas_de_satisfacao_select on public.pesquisas_de_satisfacao;
create policy pesquisas_de_satisfacao_select on public.pesquisas_de_satisfacao
  for select to authenticated using (organization_id in (select public.fn_user_org_ids()));

revoke all on public.pesquisas_de_satisfacao from public, anon, authenticated;
grant select on public.pesquisas_de_satisfacao to authenticated;
grant select, insert, update, delete on public.pesquisas_de_satisfacao to service_role;
