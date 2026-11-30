import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';
const domain = createRequire(import.meta.url)('../core/case-domain.js');
const config = { vpName: '副主席甲', committee: ['主訪乙', '陪訪丙'] };
const task = { type: 'renewal', member: '副主席甲', lead: '主訪乙' };
const edge = readFileSync(new URL('../../../supabase/functions/app-api/index.ts', import.meta.url), 'utf8');

test('副主席本人續約只由有效主訪委員代理，一般案件及其他委員不擴權', () => {
  const access = (name, role = 'committee', item = task) => domain.decisionManagement(item, { name, role }, config);
  assert.deepEqual(access('主訪乙'), { recused: false, delegated: true, canManage: true });
  assert.equal(access('副主席甲', 'vp').recused, true);
  assert.equal(access('副主席甲', 'vp').canManage, false);
  for (const item of [task, { ...task, member: '其他會員' }, { ...task, lead: '陪訪丙' }, { ...task, handoverPending: true }, { ...task, type: 'departure' }]) {
    if (item !== task) assert.equal(access('主訪乙', 'committee', item).canManage, false);
  }
  assert.equal(access('陪訪丙').canManage, false);
  assert.equal(domain.decisionManagement(task, { name: '主訪乙', role: 'committee' }, { ...config, committee: [] }).canManage, false);
  assert.equal(access('系統開發人員 Admin', 'admin').canManage, true);
  assert.equal(access('副主席甲', 'vp', { ...task, member: '其他會員' }).canManage, true);
  assert.equal(domain.feedbackParticipation(task, {}, '副主席甲', [config.vpName, ...config.committee]).eligible, false);
});

function section(name) {
  const start = edge.indexOf(`async function ${name}(`);
  assert.ok(start >= 0, name);
  const end = edge.indexOf('\nasync function ', start + 1);
  return edge.slice(start, end < 0 ? undefined : end);
}

test('開票後端只允許本案管理者，迴避者與一般委員無法呼叫開票 RPC', async () => {
  const source = section('openVoteSnapshot')
    .replaceAll(': any', '').replaceAll(': Context', '').replaceAll(' as any', '');
  const manager = edge.slice(edge.indexOf('function caseManagement('), edge.indexOf('\nasync function ensureTaskCase'))
    .replaceAll(': any', '').replaceAll(': Context', '');
  const calls = [];
  const context = vm.createContext({
    normalizedDeadline: () => '2099-01-01T00:00:00Z',
    db: async (path, options) => {
      calls.push({ path, options });
      return path.startsWith('tasks?') ? [{ case_id: 'case-1' }] : [{ id: 'snapshot-1' }];
    },
  });
  vm.runInContext(manager + '\n' + source, context);
  const open = context.openVoteSnapshot;
  for (const role of ['committee', 'vp', 'admin']) {
    await assert.rejects(open({ canManageDecision: false, task: { title: '副主席甲' } }, {}, {}, { role, name: '其他人' }), /本案代理主訪委員/);
  }
  await assert.rejects(open({ canManageDecision: true, task: { title: '副主席甲' } }, {}, {}, { role: 'vp', name: '副主席甲' }), /本人須迴避/);
  assert.equal(calls.length, 0);
  await open({ canManageDecision: true, task: { id: 'task-1', title: '副主席甲' } }, { revision: 7 }, { form: {} }, { role: 'committee', name: '主訪乙', personId: 'lead-1', userId: 'auth-1' });
  const payload = JSON.parse(calls[0].options.body);
  assert.equal(payload.p_actor, 'lead-1');
  assert.equal(payload.p_actor_auth_user_id, 'auth-1');
  assert.equal(payload.p_expected_revision, 7);
});

test('代理流程全程使用案件權限，維持重設及具名票向的原權限', () => {
  for (const name of ['prepareCaseFeedbackCall', 'prepareCaseVoteCall', 'sendCaseResultAnnouncement', 'saveCaseResultAnnouncementCopy', 'saveCaseLeadersSent', 'saveCaseAdvisorConfirmation']) {
    assert.match(section(name), /caseManagement\(access, context\)/, name);
  }
  const ui = readFileSync(new URL('../assets/js/case-workflow.js', import.meta.url), 'utf8');
  assert.match(ui, /function canManageCase\(\)\{return management\(\)\.canManage;/);
  assert.match(ui, /function canViewNamedVotes\(\)\{return \["vp","admin"\]\.includes/);
  assert.match(ui, /privateTools\.hidden=!canManageCase\(\)/);
  assert.match(ui, /#downloadVoteResult"\)\.addEventListener\("click",async\(\)=>\{\s*if\(!canManageCase\(\)/);
  assert.match(ui, /#resetCase"\)\.addEventListener\("click",async\(\)=>\{if\(!isVp\(\)/);
  assert.match(ui, /if\(management\(\)\.recused\)\{document\.querySelector\("main"\)\.hidden=true/);
});
