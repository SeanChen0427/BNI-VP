-- Sean 2026-11-30: the lead committee member manages a recused VP's case.
-- Patch current function bodies in place; never replay historical migrations.
begin;

do $versions$
declare item record;
begin
  for item in select * from (values
    ('public','edge_prepare_case_feedback_call','ecf6e60d147a82defcd79ce042cc16eb'),
    ('public','edge_prepare_case_vote_call','a68c7f3d4575d6e7905a8290d7521f43'),
    ('public','edge_mark_task_result_announcement_sent','8cfd3ab51cfc55842e76bff04c3982b4'),
    ('public','edge_save_case_state_as_user','0c7625e7a790fdec6b9300b14b3bccd2'),
    ('private','protect_case_closure','b3517bf3baee0857006f890b998426aa'),
    ('private','validate_feedback_write','ed8b9f37de114b7eb8f2d7edab74385a')
  ) as versions(schema_name,function_name,body_md5) loop
    if (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname=item.schema_name and p.proname=item.function_name
          and md5(p.prosrc)=item.body_md5) <> 1 then
      raise exception 'Function version drift: %.%', item.schema_name,item.function_name;
    end if;
  end loop;
end;
$versions$;

create or replace function private.can_manage_task_decision(p_task_id uuid, p_actor uuid, p_auth_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.tasks t
    join public.people actor on actor.id = p_actor and actor.status = 'active'
    join public.app_accounts aa on aa.auth_user_id = p_auth_user and aa.enabled
    where t.id = p_task_id and t.category in ('renewal', 'new', 'industry')
      and not coalesce(t.handover_pending, false)
      and btrim(actor.display_name) <> btrim(t.title)
      and not exists (select 1 from public.members m where m.id = t.member_id and m.person_id = p_actor)
      and (
        (aa.role = 'admin' and actor.display_name = '系統開發人員 Admin')
        or exists (
          select 1 from public.committee_terms ct
          where ct.person_id = actor.id and ct.role::text = aa.role::text
            and ct.status = 'active' and ct.has_voting_right
            and ct.starts_on <= (now() at time zone 'Asia/Taipei')::date
            and (ct.ends_on is null or ct.ends_on >= (now() at time zone 'Asia/Taipei')::date)
            and (aa.role = 'vp' or (aa.role = 'committee' and t.lead_person_id = actor.id and exists (
              select 1 from public.committee_terms vp
              join public.people applicant on applicant.id = vp.person_id and applicant.status = 'active'
              where vp.role = 'vp' and vp.status = 'active' and vp.has_voting_right
                and vp.starts_on <= (now() at time zone 'Asia/Taipei')::date
                and (vp.ends_on is null or vp.ends_on >= (now() at time zone 'Asia/Taipei')::date)
                and (btrim(applicant.display_name) = btrim(t.title)
                  or exists (select 1 from public.members m where m.id = t.member_id and m.person_id = applicant.id))
            )))
        )
      )
  );
$$;
revoke all on function private.can_manage_task_decision(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function private.can_manage_task_decision(uuid,uuid,uuid) to service_role;

-- Only the service RPC may establish a selected actor for the closure triggers.
-- Ordinary authenticated requests cannot turn a custom setting into authorization.
create or replace function private.delegated_case_closure(p_case_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(current_setting('role', true) = 'service_role', false)
    and exists (
      select 1 from public.tasks t where t.case_id = p_case_id
        and t.id::text = nullif(current_setting('fulian.decision_task_id', true), '')
        and private.can_manage_task_decision(t.id,
          nullif(current_setting('fulian.decision_actor_id', true), '')::uuid, auth.uid())
    );
$$;
revoke all on function private.delegated_case_closure(uuid) from public, anon, authenticated;
grant execute on function private.delegated_case_closure(uuid) to service_role;

do $patch$
declare
  name text;
  oid_value oid;
  definition text;
  original text;
begin
  -- Current definitions are retained except for these exact authorization clauses.
  foreach name in array array['edge_prepare_case_feedback_call','edge_prepare_case_vote_call','edge_mark_task_result_announcement_sent'] loop
    select p.oid into strict oid_value from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname=name;
    definition := pg_get_functiondef(oid_value);
    original := 'if actor_role is null or actor_role not in (''admin'', ''vp'') then';
    if strpos(definition, original) = 0 then raise exception 'Unexpected manager guard in %', name; end if;
    definition := replace(definition, original,
      'if not private.can_manage_task_decision(p_task_id, p_actor, p_actor_auth_user_id) then');
    execute definition;
  end loop;

  select p.oid into strict oid_value from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='edge_save_case_state_as_user';
  definition := pg_get_functiondef(oid_value);
  original := 'if actor_role not in (''admin'', ''vp'') then';
  if strpos(definition, original) = 0 then raise exception 'Unexpected closure guard'; end if;
  definition := replace(definition, original,
    'if not private.can_manage_task_decision(p_task_id, p_actor, p_actor_auth_user_id) then');
  original := 'perform set_config(''request.jwt.claim.sub'', p_actor_auth_user_id::text, true);';
  if strpos(definition, original) = 0 then raise exception 'Missing authenticated closure context'; end if;
  definition := replace(definition, original, original || E'\n  perform set_config(''fulian.decision_task_id'', p_task_id::text, true);\n  perform set_config(''fulian.decision_actor_id'', p_actor::text, true);');
  execute definition;

  select p.oid into strict oid_value from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='private' and p.proname='protect_case_closure';
  definition := pg_get_functiondef(oid_value);
  original := 'and not (select private.has_role(array[''admin''::public.app_role, ''vp''::public.app_role])) then';
  if strpos(definition, original) = 0 then raise exception 'Unexpected case closure trigger'; end if;
  definition := replace(definition, original,
    'and not (select private.has_role(array[''admin''::public.app_role, ''vp''::public.app_role])) and not private.delegated_case_closure(new.id) then');
  execute definition;

  select p.oid into strict oid_value from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='private' and p.proname='validate_feedback_write';
  definition := pg_get_functiondef(oid_value);
  original := 'and coalesce((select private.current_app_role()) in (''vp'', ''admin''), false)';
  if strpos(definition, original) = 0 then raise exception 'Missing historical feedback lock guard'; end if;
  definition := replace(definition, original,
    'and (coalesce((select private.current_app_role()) in (''vp'', ''admin''), false) or private.delegated_case_closure(new.case_id))');
  execute definition;
end;
$patch$;
commit;
