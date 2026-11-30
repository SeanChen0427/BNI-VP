// Isolated PostgreSQL only. Never connects to a Supabase project.
// PGLITE_MODULE_PATH=/absolute/path/to/pglite/dist/index.js node scripts/verify-case-delegation-sql.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
if (!process.env.PGLITE_MODULE_PATH) throw new Error('Provide PGLITE_MODULE_PATH');
const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE_PATH).href);
const db = new PGlite();
const read = name => readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8');
const definition = (sql, name) => {
  const start = sql.indexOf(`create or replace function ${name}(`);
  assert.ok(start >= 0, name);
  return sql.slice(start, sql.indexOf('$$;', start) + 3);
};
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
let checks = 0;
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema private; create schema auth;
    create type app_role as enum ('admin','vp','committee','chair');
    create type case_type as enum ('renewal','new','industry','midterm','departure');
    create type vote_choice as enum ('approve','reject');
    create table people(id uuid primary key,display_name text,status text);
    create table app_accounts(auth_user_id uuid primary key,role app_role,enabled boolean);
    create table committee_terms(id uuid default gen_random_uuid(),person_id uuid,role text,status text,has_voting_right boolean,starts_on date,ends_on date,created_at timestamptz default now());
    create table members(id uuid primary key,person_id uuid);
    create table cases(id uuid primary key,type text,stage text,member_id uuid,applicant_name_snapshot text,completed_at timestamptz,updated_by uuid);
    create table tasks(id uuid primary key,case_id uuid,category text,title text,member_id uuid,status text default 'pending',handover_pending boolean default false,lead_person_id uuid,completed_at timestamptz,completed_by uuid,revision bigint default 1);
    create table task_case_states(task_id uuid primary key,workflow jsonb,draft jsonb default '{}',revision bigint,updated_by uuid);
    create table vote_snapshots(id uuid primary key default gen_random_uuid(),case_id uuid,status text,deadline_at timestamptz,opened_at timestamptz,closed_at timestamptz,original_base integer,eligible_base integer);
    create table vote_snapshot_voters(snapshot_id uuid,person_id uuid,role text,term_id uuid,is_recused boolean,recusal_reason text);
    create table votes(snapshot_id uuid,voter_person_id uuid,choice vote_choice,actor_auth_user_id uuid,correction_reason text,unique(snapshot_id,voter_person_id));
    create table case_feedback(id uuid primary key default gen_random_uuid(),case_id uuid,author_person_id uuid,body text,submitted_at timestamptz default now(),updated_at timestamptz default now(),locked_at timestamptz,submitted_by_person_id uuid);
    create table case_events(case_id uuid,event_type text,actor_person_id uuid,details jsonb);
    create table line_group_targets(id uuid primary key,status text,route_key text,purpose text,oa_channel text,display_name text);
    create table case_feedback_calls(id uuid,task_id uuid,case_id uuid,group_target_id uuid,environment text,case_type case_type,applicant_snapshot text,profession_snapshot text,interview_date date,lead_interviewer_snapshot text,companion_interviewer_snapshot text,token_sha256 text,message_sha256 text,status text,created_by uuid,created_by_auth_user_id uuid,copied_at timestamptz,created_at timestamptz default now(),error_message text);
    create table case_feedback_call_responders(call_id uuid,person_id uuid,display_name_snapshot text,role text);
    create table case_vote_calls(id uuid,task_id uuid,case_id uuid,snapshot_id uuid,group_target_id uuid,environment text,is_test boolean,case_type case_type,applicant_snapshot text,profession_snapshot text,deadline_at timestamptz,token_sha256 text,message_sha256 text,status text,created_by uuid,created_by_auth_user_id uuid,copied_at timestamptz,created_at timestamptz default now(),error_message text);
    create table case_vote_call_voters(call_id uuid,person_id uuid,display_name_snapshot text,role text,is_recused boolean);
    create table case_result_line_deliveries(id uuid);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  `);
  const initial = await read('20260720070454_initial_schema');
  for (const name of ['private.current_app_role', 'private.is_active_committee_person', 'private.has_role', 'private.set_updated_at', 'private.protect_case_closure']) await db.exec(definition(initial, name));
  await db.exec(await read('20261001090000_fix_historical_feedback_closure'));
  await db.exec(`create trigger feedback_updated before update on case_feedback for each row execute function private.set_updated_at();
    create trigger feedback_validate before insert or update on case_feedback for each row execute function private.validate_feedback_write();
    create trigger case_closure before update on cases for each row execute function private.protect_case_closure();`);
  await db.exec(definition(await read('20260725103000_normalize_case_participation'), 'public.edge_ensure_task_case'));
  await db.exec(definition(await read('20260725150000_transactional_case_operations'), 'public.edge_open_task_vote'));
  await db.exec(await read('20260804014500_fix_case_feedback_lock_order'));
  await db.exec(await read('20260811010000_record_only_case_closure'));
  for (const name of ['public.edge_prepare_case_feedback_call', 'public.edge_prepare_case_vote_call']) await db.exec(definition(await read('20260829023000_promote_test_calls_to_production'), name));
  await db.exec(definition(await read('20260810143000_case_result_line_delivery'), 'public.edge_mark_task_result_announcement_sent'));
  await db.exec(`revoke all on function public.edge_open_task_vote(uuid,uuid,uuid,jsonb,bigint,timestamptz) from public;
    grant execute on function public.edge_open_task_vote(uuid,uuid,uuid,jsonb,bigint,timestamptz) to service_role;`);
  for (const [n, role, name] of [[1,'vp','副主席甲'],[2,'committee','主訪乙'],[3,'committee','陪訪丙'],[4,'admin','系統開發人員 Admin'],[5,'committee','卸任丁'],[6,'chair','主席戊']]) {
    await db.query("insert into people values ($1,$2,'active')", [id(n), name]);
    await db.query('insert into app_accounts values ($1,$2,true)', [id(n+100), role]);
    if (['vp','committee'].includes(role)) await db.query("insert into committee_terms(person_id,role,status,has_voting_right,starts_on,ends_on) values ($1,$2,'active',true,current_date-365,current_date+365)", [id(n),role]);
  }
  await db.query("update committee_terms set status='ended' where person_id=$1", [id(5)]);
  for (const n of [10,11,12,13]) {
    await db.query("insert into cases(id,type,stage,applicant_name_snapshot) values ($1,'renewal','feedback','副主席甲')", [id(n)]);
    await db.query("insert into tasks(id,case_id,category,title,lead_person_id) values ($1,$1,'renewal','副主席甲',$2)", [id(n),id(2)]);
    await db.query(`insert into task_case_states(task_id,workflow,revision) values ($1,'{"wordSaved":true,"feedback":{"主訪乙":"回饋甲","陪訪丙":"回饋乙"}}',1)`, [id(n)]);
    await db.query("insert into case_feedback(case_id,author_person_id,body) values ($1,$2,'原回饋')", [id(n),id(2)]);
  }
  const close = (n, actor, revision = 1) => db.query(`select edge_save_case_state_as_user($1,$2,$3,'{"closed":true,"advisorStatus":"confirmed","resultAnnouncementSent":true}','{}',$4,null)`, [id(n),id(actor),id(actor+100),revision]);
  await assert.rejects(close(10,2), /只有副主席或 Admin 可結案/); checks++;
  const catalogQuery = `select p.oid,p.proname,md5(p.prosrc) as body_md5,p.proacl::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and p.proname in ('edge_prepare_case_vote_call','edge_prepare_case_feedback_call','edge_mark_task_result_announcement_sent','edge_save_case_state_as_user','protect_case_closure','validate_feedback_write') order by p.proname`;
  const beforeCatalog = (await db.query(catalogQuery)).rows;
  await db.exec(await readFile(new URL('../supabase/manual-deployments/20261130-vp-recusal/001-decision-delegate.apply.sql', import.meta.url),'utf8'));
  const canManage = async (n, actor) => (await db.query('select private.can_manage_task_decision($1,$2,$3) as allowed',[id(n),id(actor),id(actor+100)])).rows[0].allowed;
  const afterCatalog = (await db.query(catalogQuery)).rows;
  assert.deepEqual(afterCatalog.map(({body_md5,...rest})=>rest),beforeCatalog.map(({body_md5,...rest})=>rest)); checks++;
  assert.equal((await db.query('select private.can_manage_task_decision($1,$2,$3) as allowed',[id(10),id(2),id(101)])).rows[0].allowed,false); checks++;
  for (const [actor, expected] of [[1,false],[2,true],[3,false],[4,true],[5,false],[6,false]]) { assert.equal(await canManage(10,actor),expected); checks++; }
  await db.query("update tasks set title='其他會員' where id=$1",[id(11)]);
  assert.equal(await canManage(11,2),false); checks++;
  assert.equal(await canManage(11,1),true); checks++;
  await db.query('update tasks set handover_pending=true where id=$1',[id(12)]);
  assert.equal(await canManage(12,2),false); checks++;
  await db.query("update people set status='inactive' where id=$1",[id(2)]);
  assert.equal(await canManage(10,2),false); checks++;
  await db.query("update people set status='active' where id=$1",[id(2)]);
  // An ordinary JWT cannot forge service-only trigger context.
  await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('fulian.decision_task_id',$2,false),set_config('fulian.decision_actor_id',$3,false)",[id(102),id(10),id(2)]);
  await assert.rejects(db.query("update cases set stage='closed' where id=$1",[id(10)]),/只有副主席或 Admin/); checks++;
  await db.exec('set role authenticated');
  await assert.rejects(close(10,2),/permission denied/); checks++;
  await db.exec('reset role');
  for (const actor of [1,3,5,6]) { await assert.rejects(close(10,actor),/只有副主席或 Admin|登入人員不具當期角色/); checks++; }
  // Real opening RPC retains quorum and excludes the applicant in its snapshot.
  const deadline = '2099-01-01T00:00:00Z';
  await db.query("select edge_open_task_vote($1,$2,$3,'{\"wordSaved\":true}',1,$4)",[id(10),id(2),id(102),deadline]);
  const snapshot = (await db.query('select * from vote_snapshots where case_id=$1',[id(10)])).rows[0];
  assert.equal(snapshot.original_base,3); assert.equal(snapshot.eligible_base,2); checks+=2;
  assert.equal((await db.query('select is_recused from vote_snapshot_voters where snapshot_id=$1 and person_id=$2',[snapshot.id,id(1)])).rows[0].is_recused,true); checks++;
  await db.query("insert into line_group_targets values ($1,'active','committee','production','committee','正式群')",[id(90)]);
  const prepare = actor => db.query("select edge_prepare_case_vote_call($1,$2,$3,$4,2,$5,$6,repeat('a',64),repeat('b',64),$7,'副主席甲','合成專業別',now())",[id(80),id(10),id(actor),id(actor+100),snapshot.id,id(90),deadline]);
  for (const actor of [1,3,5,6]) { await assert.rejects(prepare(actor),/只有副主席或 Admin/); checks++; }
  await prepare(2); checks++;
  assert.equal((await db.query('select created_by from case_vote_calls')).rows[0].created_by,id(2)); checks++;
  assert.equal((await db.query('select is_recused from case_vote_call_voters where person_id=$1',[id(1)])).rows[0].is_recused,true); checks++;
  // The real transactional closure locks historical feedback without altering it.
  const before = (await db.query('select * from case_feedback where case_id=$1',[id(10)])).rows[0];
  await db.query("update committee_terms set status='ended' where person_id=$1",[id(3)]);
  await db.exec('set role service_role');
  await assert.rejects(close(10,2,1),/CASE_CONFLICT/); checks++;
  await close(10,2,3); checks++;
  await db.exec('reset role');
  const after = (await db.query('select * from case_feedback where case_id=$1',[id(10)])).rows[0];
  assert.ok(after.locked_at); assert.deepEqual({...after,locked_at:null,updated_at:before.updated_at},before); checks++;
  assert.equal((await db.query('select stage from cases where id=$1',[id(10)])).rows[0].stage,'closed'); checks++;
  assert.equal((await db.query('select completed_by from tasks where id=$1',[id(10)])).rows[0].completed_by,id(2)); checks++;
  assert.equal((await db.query('select status from vote_snapshots where id=$1',[snapshot.id])).rows[0].status,'closed'); checks++;
  await db.exec(await readFile(new URL('../supabase/manual-deployments/20261130-vp-recusal/001-decision-delegate.rollback.sql', import.meta.url),'utf8'));
  assert.deepEqual((await db.query(catalogQuery)).rows,beforeCatalog); checks++;
  await db.exec(await readFile(new URL('../supabase/manual-deployments/20261130-vp-recusal/001-decision-delegate.apply.sql', import.meta.url),'utf8')); checks++;
  console.log(`PASS ${checks} isolated PostgreSQL checks: delegate scope, recusal, inactive roles, quorum, vote call, closure, preserved feedback, conflicts and RPC access.`);
} finally { await db.close(); }
