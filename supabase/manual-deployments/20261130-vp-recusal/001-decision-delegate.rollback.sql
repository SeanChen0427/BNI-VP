-- Emergency rollback of this patch only. No business row changes.
-- Check the recorded post-deploy fingerprints before running; do not replace later fixes.
begin;
do $rollback$
declare name text; oid_value oid; definition text; changed text; original text;
begin
  foreach name in array array['edge_prepare_case_feedback_call','edge_prepare_case_vote_call','edge_mark_task_result_announcement_sent'] loop
    select p.oid into strict oid_value from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=name;
    definition := pg_get_functiondef(oid_value);
    changed := 'if not private.can_manage_task_decision(p_task_id, p_actor, p_actor_auth_user_id) then';
    if strpos(definition,changed)=0 then raise exception 'Rollback drift in %',name; end if;
    execute replace(definition,changed,'if actor_role is null or actor_role not in (''admin'', ''vp'') then');
  end loop;
  select p.oid into strict oid_value from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='edge_save_case_state_as_user';
  definition := pg_get_functiondef(oid_value);
  changed := 'if not private.can_manage_task_decision(p_task_id, p_actor, p_actor_auth_user_id) then';
  if strpos(definition,changed)=0 then raise exception 'Rollback closure drift'; end if;
  definition := replace(definition,changed,'if actor_role not in (''admin'', ''vp'') then');
  changed := E'\n  perform set_config(''fulian.decision_task_id'', p_task_id::text, true);\n  perform set_config(''fulian.decision_actor_id'', p_actor::text, true);';
  if strpos(definition,changed)=0 then raise exception 'Rollback context drift'; end if;
  execute replace(definition,changed,'');

  select p.oid into strict oid_value from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='protect_case_closure';
  definition := pg_get_functiondef(oid_value);
  changed := ' and not private.delegated_case_closure(new.id)';
  if strpos(definition,changed)=0 then raise exception 'Rollback trigger drift'; end if;
  execute replace(definition,changed,'');

  select p.oid into strict oid_value from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='validate_feedback_write';
  definition := pg_get_functiondef(oid_value);
  original := 'coalesce((select private.current_app_role()) in (''vp'', ''admin''), false)';
  changed := '(' || original || ' or private.delegated_case_closure(new.case_id))';
  if strpos(definition,changed)=0 then raise exception 'Rollback feedback drift'; end if;
  execute replace(definition,changed,original);
end;
$rollback$;
drop function private.delegated_case_closure(uuid);
drop function private.can_manage_task_decision(uuid,uuid,uuid);
commit;
