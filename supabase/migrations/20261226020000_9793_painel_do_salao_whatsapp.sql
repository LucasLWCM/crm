-- manifest: Função `fn_painel_do_salao_whatsapp`: quantas clientes chamaram no WhatsApp num período, quantas tiveram resposta, em quanto tempo, quantas têm horário e quantas compareceram. É o funil do painel de Desempenho do salão.
--
-- "Chamou" é a cliente que puxou a conversa: mensagem dela sem nenhuma outra na conversa nos três dias
-- anteriores. Quem só respondeu a um lembrete do salão não conta. Cada cliente conta uma vez no período.
--
-- Só o servidor chama (service_role), sempre com a organização de quem está logada.
-- Reaplicável: `create or replace`.

create or replace function public.fn_painel_do_salao_whatsapp(
  p_org uuid, p_de date, p_ate date, p_fuso text, p_ignorar text[] default '{}'
) returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with janela as (
    select (p_de::timestamp at time zone p_fuso) as de, ((p_ate + 1)::timestamp at time zone p_fuso) as ate
  ), falas as (
    select m.conversation_id, m.direction, m.sent_at,
      lag(m.sent_at) over (partition by m.conversation_id order by m.sent_at, m.id) as anterior
    from public.messages m, janela j
    where m.organization_id = p_org and m.type <> 'reaction'
      and m.sent_at >= j.de - interval '3 days' and m.sent_at < j.ate
  ), chamadas as (
    select distinct on (c.contact_id) c.contact_id, f.conversation_id, f.sent_at
    from falas f
    join public.conversations c
      on c.id = f.conversation_id and c.organization_id = p_org and not coalesce(c.is_group, false)
    join public.contacts k on k.id = c.contact_id and k.organization_id = p_org
    cross join janela j
    where f.direction = 'inbound' and f.sent_at >= j.de
      and (f.anterior is null or f.anterior < f.sent_at - interval '3 days')
      and not exists (
        select 1 from unnest(p_ignorar) i
        where right(regexp_replace(k.phone_number, '\D', '', 'g'), 8) = right(regexp_replace(i, '\D', '', 'g'), 8)
      )
      and not exists (
        select 1 from public.crm_leads n
        where n.organization_id = p_org and n.contact_id = c.contact_id and n.nao_comercial_em is not null
      )
    order by c.contact_id, f.sent_at
  ), medidas as (
    select
      (select min(r.sent_at) from public.messages r
        where r.organization_id = p_org and r.conversation_id = ch.conversation_id
          and r.direction = 'outbound' and r.type <> 'reaction' and r.sent_at >= ch.sent_at) - ch.sent_at as espera,
      coalesce(v.agendou, false) as agendou,
      coalesce(v.compareceu, false) as compareceu
    from chamadas ch
    left join lateral (
      select bool_or(true) as agendou,
        bool_or(l.source_metadata -> 'fresha_funil' ->> 'visita' like 'compareceu:%') as compareceu
      from public.crm_leads l
      where l.organization_id = p_org and l.contact_id = ch.contact_id
        and (l.closed_at is null or l.closed_at >= ch.sent_at)
        and l.source_metadata -> 'fresha_funil' ->> 'visita' is not null
    ) v on true
  )
  select jsonb_build_object(
    'chamaram', count(*),
    'respondidas', count(espera),
    'agendaram', count(*) filter (where agendou),
    'compareceram', count(*) filter (where compareceu),
    'espera_mediana_s', round(percentile_cont(0.5) within group (order by extract(epoch from espera))::numeric),
    'desde', (select (min(sent_at) at time zone p_fuso)::date from public.messages where organization_id = p_org)
  ) from medidas;
$$;

revoke all on function public.fn_painel_do_salao_whatsapp(uuid, date, date, text, text[]) from public, anon, authenticated;
grant execute on function public.fn_painel_do_salao_whatsapp(uuid, date, date, text, text[]) to service_role;
