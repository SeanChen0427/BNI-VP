import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createRequire} from "node:module";
import {buildMonthEnd,remainingMeetings,monthEndWindow} from "../../bni-analysis/engine/month-end.mjs";
import {createMonthEndApi} from "../services/month-end.mjs";
const D=createRequire(import.meta.url)("../core/month-end-domain.js");
const zero={present:0,absent:0,late:0,medical:0,substitute:0,refGivenInternal:0,refGivenExternal:0,refReceivedInternal:0,refReceivedExternal:0,visitors:0,oneToOne:0,tyfcb:0,ceu:0};
const report=(...members)=>({members:members.map(m=>({...zero,...m}))});
// 半年 26 週、滾出 5 週、當月已開 4 週、剩 1 週：總週數 26。
const run=(half,current={},rolled={})=>buildMonthEnd({month:"2026-12",asOf:"2026-12-24",roster:["測試甲"],
  half:report({name:"測試甲",present:26,...half}),rolledOut:report({name:"測試甲",present:5,...rolled}),current:report({name:"測試甲",present:4,...current})});

test("視窗為前五個月加當月，剩餘例會只數截止日之後的週二",()=>{
  assert.deepEqual(monthEndWindow("2026-12"),{window:{start:"2026-07-01",end:"2026-12-31"},half:{start:"2026-06-01",end:"2026-11-30"},rolledOut:{start:"2026-06-01",end:"2026-06-30"}});
  assert.deepEqual(monthEndWindow("2027-02").half,{start:"2026-08-01",end:"2027-01-31"});
  assert.deepEqual(remainingMeetings("2026-12","2026-12-24"),["2026-12-29"]);
  assert.deepEqual(remainingMeetings("2026-12","2026-12-29"),[]);
});
test("滾出月份先扣除，再加當月實績；缺口是實際次數，不含正常參與假設",()=>{
  const result=run({oneToOne:50,refGivenInternal:40,ceu:6},{oneToOne:5,refGivenExternal:2},{oneToOne:5,refGivenInternal:5,ceu:0}),m=result.members[0];
  assert.equal(result.totalWeeks,26);assert.equal(m.metrics.oneToOne,50);assert.equal(m.metrics.referral,37);
  // 20 出席＋15 引薦（1.42）＋10 一對一（1.92）＋15 培訓＝60；一對一補到 52、引薦補到 39。
  assert.equal(m.projectedTotal,60);assert.deepEqual(m.actions,{oneToOne:2,referral:2,education:0});assert.equal(m.status,"gap");
});
test("剩餘例會會提高週均門檻：現在綠燈但不補會掉燈者要提醒",()=>{
  const m=run({oneToOne:50,refGivenInternal:39,ceu:6}).members[0];
  assert.equal(m.currentLight,"green");assert.notEqual(m.projectedLight,"green");assert.equal(m.droppingFromGreen,true);assert.equal(m.actions.oneToOne,2);
});
test("出席滿分者即使缺口很大也只給一對一、引薦、培訓",()=>{
  const m=run({}).members[0];
  assert.equal(m.status,"gap");assert.deepEqual(m.alternatives,[]);assert.deepEqual(m.actions,{oneToOne:52,referral:39,education:6});assert.equal(m.reachableTotal,70);
});
test("缺席使三項全滿仍不足 70 分，才另給來賓或引薦金額",()=>{
  const blocked=run({present:25,absent:1}).members[0];
  assert.equal(blocked.status,"attendance");assert.equal(blocked.controllableCeiling,65);assert.ok(blocked.alternatives.length);
  const enough=run({present:25,absent:1,tyfcb:900000}).members[0];
  assert.equal(enough.status,"gap");assert.deepEqual(enough.alternatives,[]);
  const message=D.memberMessage(blocked,run({present:25,absent:1}));
  assert.match(message,/來賓 \d+ 位|引薦金額 [\d,]+ 元/);
});
test("滾出的缺席不再扣分；補登差異為負時標示核對",()=>{
  assert.equal(run({present:25,absent:1},{},{present:4,absent:1}).members[0].scores.absence,20);
  assert.equal(run({visitors:1},{},{visitors:2}).members[0].needsReview,true);
});
const cell=v=>`<Cell><Data>${v}</Data></Cell>`;
const xml=(start,end,present,names=["測試甲","離會丙"])=>`<Workbook><Table><Row>${cell("從:")}${cell(`${start}T00:00:00`)}</Row><Row>${cell("至:")}${cell(`${end}T00:00:00`)}</Row><Row>${cell("姓氏")}${cell("名字")}</Row>${names.map(n=>`<Row>${Array.from({length:20},(_,i)=>cell({0:n,1:"",3:present}[i]??0)).join("")}</Row>`).join("")}</Table></Workbook>`;
const row=(id,type,category,start,end,present)=>{const content=xml(start,end,present);return{id,content,report_type:type,metadata:{category},period_start:start,period_end:end,sha256:createHash("sha256").update(content).digest("hex"),imported_at:"2026-12-01"}};
const bases=()=>[row("half","half_year_palms","halfYear","2026-06-01","2026-11-30",26),row("jun","monthly_palms","monthly","2026-06-01","2026-06-30",5)];
function api({imports=bases(),today="2026-12-24"}={}){
  const saved=[];
  const handler=createMonthEndApi({today:()=>today,getImports:async()=>[...saved,...imports],downloadReport:async r=>new TextEncoder().encode(r.content),getRoster:async()=>["測試甲","缺席乙"],
    saveUpload:async u=>{const r={content:new TextDecoder().decode(u.bytes),sha256:u.sha256,report_type:"other",period_start:u.period.start,period_end:u.period.end,imported_at:"2026-12-24",metadata:{category:"monthEnd",reportMonth:u.month,asOf:u.asOf}};saved.unshift(r);return r;}});
  const call=(method,role="vp",content)=>handler({method},new URL("https://example.invalid/api/month-end"),{role},content&&{files:[{name:"a.xls",dataBase64:Buffer.from(content).toString("base64")}]});
  return{call,saved};
}
test("副主席匯入後，會員委員可查看；排除離會者並列出查無資料者",async()=>{
  const {call,saved}=api();
  assert.equal((await call("GET","committee")).uploaded,false);
  await assert.rejects(call("POST","committee",xml("2026-12-01","2026-12-24",4)),e=>e.status===403);
  await assert.rejects(call("GET","guest"),e=>e.status===403);
  await call("POST","vp",xml("2026-12-01","2026-12-24",4));
  assert.equal(saved.length,1);assert.equal(saved[0].report_type,"other");
  const view=await call("GET","committee");
  assert.equal(view.uploaded,true);assert.deepEqual(view.members.map(m=>m.name),["測試甲"]);assert.deepEqual(view.missing,["缺席乙"]);
});
test("期間不是當月、缺基礎報表或指紋不符時停止且不入檔",async()=>{
  const wrong=api();await assert.rejects(wrong.call("POST","vp",xml("2026-11-01","2026-11-30",4)),/請匯出 2026-12-01/);assert.equal(wrong.saved.length,0);
  const none=api({imports:[]});await assert.rejects(none.call("POST","vp",xml("2026-12-01","2026-12-24",4)),/缺少前五個月/);assert.equal(none.saved.length,0);
  const broken=bases();broken[0].sha256="0".repeat(64);
  await assert.rejects(api({imports:broken}).call("POST","vp",xml("2026-12-01","2026-12-24",4)),/指紋不一致/);
});
test("迄日選到月底時仍以匯入當天計算剩餘例會",async()=>{
  assert.deepEqual((await api().call("POST","vp",xml("2026-12-01","2026-12-31",4))).remainingMeetings,["2026-12-29"]);
});
test("提醒文字包含差距與例會期限",()=>{
  const data=run({oneToOne:50,refGivenInternal:39,ceu:6}),text=D.memberMessage(data.members[0],data);
  assert.match(text,/12\/29 例會前/);assert.match(text,/一對一 2 次/);assert.doesNotMatch(text+D.summaryMessage(data),/undefined|NaN|來賓/);
});
