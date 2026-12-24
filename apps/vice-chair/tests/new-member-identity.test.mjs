import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { matchPendingToPalms } from "../../../supabase/functions/app-api/palms-name-match.mjs";

const read = path => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const pending = (...names) => names.map((display_name, id) => ({ id, display_name }));

test("只多打英文名時自動採用 PALMS 姓名", () => {
  const result = matchPendingToPalms(pending("測試甲 Apple"), ["測試甲", "測試乙"], ["測試乙"]);
  assert.deepEqual(result.matched.map(row => row.palmsName), ["測試甲"]);
});
test("PALMS 有英文、系統沒有時同樣以 PALMS 為準", () => {
  assert.equal(matchPendingToPalms(pending("測試甲"), ["測試甲 Apple"], []).matched[0].palmsName, "測試甲 Apple");
});
test("同名、重複建案或已有正式會員時不自動合併", () => {
  for (const args of [
    [pending("測試甲 Apple"), ["測試甲", "測試甲 Amy"], []],
    [pending("測試甲 Apple", "測試甲 Amy"), ["測試甲"], []],
    [pending("測試甲 Apple"), ["測試甲"], ["測試甲"]],
  ]) {
    const result = matchPendingToPalms(...args);
    assert.equal(result.matched.length, 0);
    assert.ok(result.ambiguous.length);
  }
});
test("錯字只提供建議，完全找不到則明確列出", () => {
  const result = matchPendingToPalms(pending("測試丙", "Apple"), ["測式丙"], []);
  assert.deepEqual(result.suggestions[0].candidates, ["測式丙"]);
  assert.equal(result.missing[0].item.display_name, "Apple");
  assert.equal(result.matched.length, 0);
});
test("更正通道限副主席與 Admin，且保留案件鎖", () => {
  const sql = read("supabase/migrations/20261224150000_new_member_identity_correction.sql");
  const edge = read("supabase/functions/app-api/index.ts");
  assert.match(sql, /old\.category = 'new'/);
  assert.match(sql, /IDENTITY_FOLLOWS_PALMS/);
  assert.match(sql, /edge_correct_new_member_identity\(uuid, text, text, text, text, uuid\)\s+from public, anon, authenticated/);
  assert.match(edge, /async function newMemberRegistrationApi[^]{0,80}leadership\(context\)/);
  assert.match(edge, /尚未對上，請到/);
  assert.match(read("apps/vice-chair/assets/js/case-board.js"), /canDelete && task\.type === "new"/);
});
