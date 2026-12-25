-- manifest: Tabela `confirmacoes_de_horario`: o andamento da confirmação de presença de cada cliente num dia da agenda da Fresha (lembrete dois dias antes, aviso na véspera, cancelamento 12 h depois). Uma linha por cliente e dia, para nenhuma rodada do cron mandar em dobro nem cancelar quem respondeu.
--
-- A agenda é da Fresha e não é copiada para cá: a linha guarda só o que a rotina já fez. `cliente` é o
-- hash do telefone, nunca o número: não identifica ninguém depois que o contato é anonimizado.
--
-- Escrita só pelo cron (service_role). Leitura por quem é da organização.
-- Reaplicável: `if not exists`, `drop policy if exists`.

create table if not exists public.confirmacoes_de_horario (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  dia date not null,
  cliente text not null,
  hora text not null,
  status text not null default 'a_lembrar'
    check (status in ('a_lembrar', 'lembrada', 'avisada', 'cancelando', 'confirmada', 'cancelada', 'sem_efeito', 'equipe')),
  motivo text,
  contact_id uuid references public.contacts(id) on delete set null,
  conversation_id uuid references public.conversations(id) on delete set null,
  lembrete_em timestamptz,
  aviso_em timestamptz,
  prazo_em timestamptz,
  ultimo_envio_em timestamptz,
  mudou_em timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (organization_id, dia, cliente)
);

create index if not exists idx_confirmacoes_de_horario_abertas
  on public.confirmacoes_de_horario (organization_id, dia)
  where status in ('a_lembrar', 'lembrada', 'avisada', 'cancelando');
create index if not exists idx_confirmacoes_de_horario_ultimo_envio
  on public.confirmacoes_de_horario (organization_id, ultimo_envio_em desc)
  where ultimo_envio_em is not null;

alter table public.confirmacoes_de_horario enable row level security;

drop policy if exists confirmacoes_de_horario_select on public.confirmacoes_de_horario;
create policy confirmacoes_de_horario_select on public.confirmacoes_de_horario
  for select to authenticated using (organization_id in (select public.fn_user_org_ids()));

revoke all on public.confirmacoes_de_horario from public, anon, authenticated;
grant select on public.confirmacoes_de_horario to authenticated;
grant select, insert, update, delete on public.confirmacoes_de_horario to service_role;
