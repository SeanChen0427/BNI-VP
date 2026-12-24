-- v1.10.5 正式套用檔：內容等同 migrations/20261224150000，加上指紋檢查並包成單一交易。
begin;
do $$ begin
  if (select md5(prosrc) from pg_proc where oid = 'public.guard_work_plan_task_identity()'::regprocedure)
    <> '02c667457df6d5729bf356ba1275e466' then raise exception 'APPLY_FINGERPRINT_MISMATCH'; end if;
end $$;
-- 新會員姓名／專業別更正，以及 PALMS 進來後以 PALMS 姓名為準。
-- 只新增更正通道與紀錄；不修改任何既有案件、票、回饋或會員資料。
-- 非新會員案件、案件類型與 source_reference 仍完全鎖定；已結案的 tasks 歷史列不改寫。

create table public.new_member_identity_corrections (
  id bigint generated always as identity primary key,
  task_id uuid not null references public.tasks(id) on delete cascade,
  provisional_member_id uuid references public.provisional_members(id) on delete cascade,
  scope text not null check (scope in ('open_case', 'closed_case', 'registration')),
  source text not null check (source in ('manual', 'palms')),
  previous_name text not null,
  previous_profession text not null default '',
  corrected_name text not null check (length(btrim(corrected_name)) between 1 and 100),
  corrected_profession text not null default '' check (length(corrected_profession) <= 200),
  corrected_by uuid not null references public.people(id) on delete restrict,
  corrected_at timestamptz not null default now()
);
create index new_member_identity_corrections_task_idx
  on public.new_member_identity_corrections (task_id, id desc);
alter table public.new_member_identity_corrections enable row level security;
revoke all on table public.new_member_identity_corrections from public, anon, authenticated;
grant select on table public.new_member_identity_corrections to service_role;

create or replace function public.guard_work_plan_task_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.source = 'vice-chair-work-plan'
    and (
      new.source is distinct from old.source
      or new.source_reference is distinct from old.source_reference
      or new.category is distinct from old.category
      or (
        btrim(new.title) is distinct from btrim(old.title)
        -- 只有 edge_correct_new_member_identity 會在同一筆交易內設定此值。
        and not (
          old.category = 'new'
          and coalesce(current_setting('fulian.identity_correction_task', true), '') = old.id::text
        )
      )
    )
  then
    raise exception using message = 'TASK_IDENTITY_IMMUTABLE';
  end if;
  return new;
end;
$$;

create or replace function public.edge_correct_new_member_identity(
  p_task_id uuid,
  p_name text,
  p_profession text,
  p_expected_name text,
  p_expected_profession text,
  p_actor uuid
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.tasks%rowtype;
  v_registration public.provisional_members%rowtype;
  v_last public.new_member_identity_corrections%rowtype;
  v_meta jsonb;
  v_scope text;
  v_old_name text;
  v_old_profession text;
  v_name text := btrim(p_name);
  v_profession text := btrim(coalesce(p_profession, ''));
begin
  if coalesce(length(v_name), 0) not between 1 and 100 or length(v_profession) > 200 then
    raise exception using message = 'IDENTITY_INVALID';
  end if;
  select * into v_task from public.tasks where id = p_task_id for update;
  if v_task.id is null or v_task.source <> 'vice-chair-work-plan' or v_task.category <> 'new' then
    raise exception using message = 'NEW_MEMBER_CASE_NOT_FOUND';
  end if;
  select * into v_registration from public.provisional_members
  where source_task_id = p_task_id and status <> 'cancelled' for update;
  if v_registration.status = 'promoted' then
    raise exception using message = 'IDENTITY_FOLLOWS_PALMS';
  end if;

  v_meta := coalesce(nullif(v_task.result_summary, ''), '{}')::jsonb;
  if v_registration.id is not null then
    v_scope := 'registration';
    v_old_name := v_registration.display_name;
    v_old_profession := v_registration.profession;
    if v_profession = '' then raise exception using message = 'IDENTITY_INVALID'; end if;
  else
    v_scope := case when v_task.status = 'completed' then 'closed_case' else 'open_case' end;
    v_old_name := v_task.title;
    v_old_profession := coalesce(v_meta->>'profession', '');
    if v_scope = 'closed_case' then
      select * into v_last from public.new_member_identity_corrections
      where task_id = p_task_id order by id desc limit 1;
      if v_last.id is not null then
        v_old_name := v_last.corrected_name;
        v_old_profession := v_last.corrected_profession;
      end if;
    end if;
  end if;

  if btrim(v_old_name) is distinct from btrim(p_expected_name)
    or btrim(v_old_profession) is distinct from btrim(coalesce(p_expected_profession, '')) then
    raise exception using message = 'IDENTITY_CONFLICT';
  end if;
  if btrim(v_old_name) = v_name and btrim(v_old_profession) = v_profession then
    raise exception using message = 'IDENTITY_UNCHANGED';
  end if;

  if v_scope = 'registration' then
    update public.provisional_members
    set display_name = v_name, profession = v_profession
    where id = v_registration.id;
  elsif v_scope = 'open_case' then
    perform set_config('fulian.identity_correction_task', p_task_id::text, true);
    update public.tasks
    set title = v_name,
        result_summary = jsonb_set(v_meta, '{profession}', to_jsonb(v_profession))::text,
        revision = revision + 1
    where id = p_task_id;
    perform set_config('fulian.identity_correction_task', '', true);

    -- 只更新已存在的草稿／流程基本資料；回饋、票與其他答案原封不動。
    update public.task_case_states
    set draft = case when draft = '{}'::jsonb then draft
          else draft || jsonb_build_object('applicant', v_name, 'profession', v_profession) end,
        workflow = case when jsonb_typeof(workflow->'form') = 'object'
          then jsonb_set(workflow, '{form}', (workflow->'form')
            || jsonb_build_object('applicant', v_name, 'profession', v_profession))
          else workflow end,
        revision = revision + 1,
        updated_by = p_actor
    where task_id = p_task_id;
  end if;

  insert into public.new_member_identity_corrections (
    task_id, provisional_member_id, scope, source, previous_name, previous_profession,
    corrected_name, corrected_profession, corrected_by
  ) values (
    p_task_id, v_registration.id, v_scope, 'manual', v_old_name, v_old_profession,
    v_name, v_profession, p_actor
  );
  return v_scope;
end;
$$;

-- 同一筆交易內先採用 PALMS 姓名再升格；任何一步失敗則全部還原。
create or replace function public.edge_promote_provisional_member_as_palms(
  p_provisional_member_id uuid,
  p_palms_name text,
  p_report_import_id uuid,
  p_actor uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_registration public.provisional_members%rowtype;
begin
  select * into v_registration from public.provisional_members
  where id = p_provisional_member_id for update;
  if v_registration.id is null or v_registration.status <> 'pending_palms' then
    raise exception using message = 'PROVISIONAL_MEMBER_NOT_PENDING';
  end if;
  if coalesce(length(btrim(p_palms_name)), 0) not between 1 and 100 then
    raise exception using message = 'IDENTITY_INVALID';
  end if;
  if btrim(p_palms_name) <> v_registration.display_name then
    update public.provisional_members set display_name = btrim(p_palms_name)
    where id = v_registration.id;
    insert into public.new_member_identity_corrections (
      task_id, provisional_member_id, scope, source, previous_name, previous_profession,
      corrected_name, corrected_profession, corrected_by
    ) values (
      v_registration.source_task_id, v_registration.id, 'registration', 'palms',
      v_registration.display_name, v_registration.profession,
      btrim(p_palms_name), v_registration.profession, p_actor
    );
  end if;
  return public.edge_promote_provisional_member(v_registration.id, p_report_import_id, p_actor);
end;
$$;

revoke all on function public.edge_correct_new_member_identity(uuid, text, text, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.edge_correct_new_member_identity(uuid, text, text, text, text, uuid)
  to service_role;
revoke all on function public.edge_promote_provisional_member_as_palms(uuid, text, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.edge_promote_provisional_member_as_palms(uuid, text, uuid, uuid)
  to service_role;
notify pgrst, 'reload schema';
commit;
