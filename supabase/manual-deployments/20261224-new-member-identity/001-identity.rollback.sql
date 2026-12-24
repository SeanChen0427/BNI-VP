-- v1.10.5 回復：還原上線前的姓名鎖並移除新函式。先還原 app-api v97 與前端，再執行本檔。
-- 更正紀錄表刻意保留，供查核或逐筆還原姓名；不刪除任何業務資料。
begin;
CREATE OR REPLACE FUNCTION public.guard_work_plan_task_identity()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if old.source = 'vice-chair-work-plan'
    and (
      new.source is distinct from old.source
      or new.source_reference is distinct from old.source_reference
      or btrim(new.title) is distinct from btrim(old.title)
      or new.category is distinct from old.category
    )
  then
    raise exception using message = 'TASK_IDENTITY_IMMUTABLE';
  end if;
  return new;
end;
$function$;
drop function if exists public.edge_correct_new_member_identity(uuid, text, text, text, text, uuid);
drop function if exists public.edge_promote_provisional_member_as_palms(uuid, text, uuid, uuid);
do $$ begin
  if (select md5(prosrc) from pg_proc where oid = 'public.guard_work_plan_task_identity()'::regprocedure)
    <> '02c667457df6d5729bf356ba1275e466' then raise exception 'ROLLBACK_FINGERPRINT_MISMATCH'; end if;
end $$;
commit;
