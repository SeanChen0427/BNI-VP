-- Catalog only. Does not advance or modify a real case.
select jsonb_build_object('functions',(select jsonb_agg(to_jsonb(item)) from (
select n.nspname as schema_name,p.proname,md5(p.prosrc) as body_md5,p.prosecdef,p.proconfig,p.proacl
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname in ('public','private') and p.proname in (
  'can_manage_task_decision','delegated_case_closure','edge_save_case_state_as_user',
  'edge_prepare_case_vote_call','edge_prepare_case_feedback_call',
  'edge_mark_task_result_announcement_sent','protect_case_closure','validate_feedback_write',
  'edge_apply_due_committee_handoffs'
) order by n.nspname,p.proname
) item),'sourceBoundaryPolicies',(select jsonb_agg(to_jsonb(policy)) from (

select policyname,permissive,roles,cmd,qual
from pg_policies where schemaname='public' and tablename='analysis_snapshots'
  and policyname='chair_boundary_source_analysis'
) policy)) as verification;
