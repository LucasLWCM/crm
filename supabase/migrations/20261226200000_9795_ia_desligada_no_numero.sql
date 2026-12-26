-- manifest: **Ligar e desligar a assistente num número, sem parar o WhatsApp.** `fn_definir_ia_do_canal` grava `metadata.ia_desligada_em`/`ia_religada_em` do canal sem tocar nas outras chaves e, ao religar, põe na fila da retomada as conversas que se mexeram enquanto ela esteve desligada. Sem backfill: ausente = ligada.
-- 9795: a assistente desligada pela equipe, por número
--
-- Religar usa a mesma fila da pausa vencida (`bot_silenced_until` no passado, lida por
-- lib/escalacao/retomada-da-pausa.ts). Ficam de fora: conversa com dono, passada para humano ('infinity'), grupo,
-- a que está dentro da pesquisa de satisfação (a rotina dela cuida) e o que passou de 24 horas. Os 10 minutos
-- antes de desligar pegam a mensagem que chegou e não deu tempo de responder.

create or replace function public.fn_definir_ia_do_canal(
  p_org uuid,
  p_canal uuid,
  p_ligada boolean
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_agora timestamptz := date_trunc('milliseconds', now());
  v_desde timestamptz;
  v_meta jsonb;
  v_conversas integer := 0;
begin
  if p_ligada is null then
    raise exception 'estado da assistente inválido' using errcode = '22023';
  end if;

  select coalesce(metadata, '{}'::jsonb) into v_meta
    from public.channel_sessions
   where organization_id = p_org and id = p_canal and archived_at is null
     for update;
  if not found then
    return jsonb_build_object('encontrado', false, 'mudou', false, 'conversas', 0);
  end if;
  if (v_meta ->> 'ia_desligada_em' is null) = p_ligada then
    return jsonb_build_object('encontrado', true, 'mudou', false, 'conversas', 0);
  end if;

  if not p_ligada then
    update public.channel_sessions
       set metadata = v_meta || jsonb_build_object('ia_desligada_em', v_agora)
     where organization_id = p_org and id = p_canal;
    return jsonb_build_object('encontrado', true, 'mudou', true, 'conversas', 0);
  end if;

  v_desde := greatest((v_meta ->> 'ia_desligada_em')::timestamptz - interval '10 minutes', v_agora - interval '24 hours');
  update public.channel_sessions
     set metadata = (v_meta - 'ia_desligada_em') || jsonb_build_object('ia_religada_em', v_agora)
   where organization_id = p_org and id = p_canal;

  update public.conversations c
     set bot_silenced_until = v_agora
   where c.organization_id = p_org
     and c.channel_session_id = p_canal
     and c.is_group = false
     and c.assigned_to_user_id is null
     and c.assignee_kind is distinct from 'user'
     and c.status in ('open', 'pending', 'claimed', 'ai_handling')
     and c.last_message_at >= v_desde
     and c.bot_silenced_until is distinct from 'infinity'::timestamptz
     and not exists (
       select 1 from public.pesquisas_de_satisfacao p
        where p.organization_id = p_org
          and p.conversation_id = c.id
          and p.silencio_ate = c.bot_silenced_until
          and p.silencio_ate > v_agora
     );
  get diagnostics v_conversas = row_count;
  return jsonb_build_object('encontrado', true, 'mudou', true, 'conversas', v_conversas);
end;
$$;

revoke execute on function public.fn_definir_ia_do_canal(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.fn_definir_ia_do_canal(uuid, uuid, boolean) to service_role;
