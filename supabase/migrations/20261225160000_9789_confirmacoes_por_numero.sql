-- manifest: Coluna `numero` em `confirmacoes_de_horario`: por qual WhatsApp do salão a cliente é lembrada (o da Shirley ou o do salão, que atende Maju e Ana). Sem ela, os dois números disputariam as mesmas linhas e a cliente receberia em dobro.
--
-- Linha que já existe é da Shirley: até aqui só havia o número dela.
-- Reaplicável: `if not exists`, `drop constraint if exists`.

alter table public.confirmacoes_de_horario
  add column if not exists numero text not null default 'shirley';
alter table public.confirmacoes_de_horario
  drop constraint if exists confirmacoes_de_horario_numero_check;
alter table public.confirmacoes_de_horario
  add constraint confirmacoes_de_horario_numero_check check (numero in ('shirley', 'salao'));
