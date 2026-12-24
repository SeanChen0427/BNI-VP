import {parsePalmsText,normalizeName} from "../../bni-analysis/engine/parse-reports.mjs";
import {buildMonthEnd,monthEndWindow} from "../../bni-analysis/engine/month-end.mjs";

const fail=(message,status=409)=>Object.assign(new Error(message),{status});
const category=row=>row.metadata?.category||(row.report_type==="monthly_palms"?"monthly":row.report_type==="half_year_palms"?"halfYear":"");
const newest=rows=>[...rows].sort((a,b)=>String(b.imported_at||"").localeCompare(String(a.imported_at||"")))[0];
const same=(row,period)=>row.period_start===period.start&&row.period_end===period.end;
async function sha256(bytes){
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
}
function checkNames(report,label){
  const names=report.members.map(member=>normalizeName(member.name));
  if(names.some(name=>!name)||new Set(names).size!==names.length)throw fail(`${label}姓名缺漏或重複，請先核對資料`);
  return report;
}
// 月底提醒只接受當月、由 1 日起的 PALMS；計分與缺口全部由分析核心計算。
export function createMonthEndApi({getImports,downloadReport,getRoster,getNewMembers=async()=>[],saveUpload,today}){
  async function readStored(row,label){
    const bytes=new Uint8Array(await downloadReport(row));
    if(await sha256(bytes)!==String(row.sha256||"").toLowerCase())throw fail(`${label}與匯入指紋不一致，請先核對資料`);
    const report=checkNames(parsePalmsText(new TextDecoder().decode(bytes),label),label);
    if(report.period.start!==row.period_start||report.period.end!==row.period_end)throw fail(`${label}期間與匯入索引不一致，請先核對資料`);
    return report;
  }
  async function analyse({month,asOf,current,imports}){
    const windows=monthEndWindow(month);
    const halfRow=newest(imports.filter(row=>category(row)==="halfYear"&&same(row,windows.half)));
    const rolledRow=newest(imports.filter(row=>category(row)==="monthly"&&same(row,windows.rolledOut)));
    const missing=[!halfRow&&`半年 PALMS（${windows.half.start} 至 ${windows.half.end}）`,!rolledRow&&`單月 PALMS（${windows.rolledOut.start} 至 ${windows.rolledOut.end}）`].filter(Boolean);
    if(missing.length)throw fail(`缺少前五個月的計算基礎：${missing.join("、")}`);
    const [half,rolledOut,roster,newMembers]=await Promise.all([readStored(halfRow,"半年 PALMS"),readStored(rolledRow,"滾出月份單月 PALMS"),getRoster(),getNewMembers()]);
    const active=[...new Set(roster.map(normalizeName).filter(Boolean))];
    if(!active.length)throw fail("現役名單讀取失敗，請先核對資料");
    return buildMonthEnd({month,asOf,half,rolledOut,current,roster:active,newMembers:newMembers.map(normalizeName).filter(name=>name&&!active.includes(name))});
  }
  return async function monthEndApi(request,url,context,body){
    if(!["vp","committee","admin"].includes(context?.role))throw fail("請先登入工作台",403);
    const day=today(),month=day.slice(0,7);
    if(request.method==="GET"){
      const imports=await getImports();
      const row=newest(imports.filter(item=>item.metadata?.category==="monthEnd"&&item.metadata?.reportMonth===month));
      if(!row)return{schema:"fulian.month-end.v1",month,uploaded:false};
      const current=await readStored(row,"當月 PALMS");
      return{...await analyse({month,asOf:row.metadata.asOf,current,imports}),uploaded:true,importedAt:row.imported_at};
    }
    if(request.method!=="POST")throw fail("不支援的操作",405);
    if(!["vp","admin"].includes(context.role))throw fail("只有副主席可以匯入月底 PALMS",403);
    const files=Array.isArray(body?.files)?body.files:[];
    if(files.length!==1)throw fail("請選擇一份當月 PALMS",400);
    let bytes;
    try{bytes=Uint8Array.from(atob(String(files[0]?.dataBase64||"")),char=>char.charCodeAt(0));}catch{throw fail("檔案內容無法讀取",400);}
    if(!bytes.length||bytes.length>8*1024*1024)throw fail("檔案內容為空或超過 8MB",400);
    const current=checkNames(parsePalmsText(new TextDecoder().decode(bytes),"當月 PALMS"),"當月 PALMS");
    const {start,end}=current.period;
    if(start!==`${month}-01`||!end||end.slice(0,7)!==month)throw fail(`報表期間是 ${start||"不明"} 至 ${end||"不明"}，請匯出 ${month}-01 至今天的 PALMS`,400);
    // 匯出迄日選到未來時，以匯入當天為準，避免少算尚未舉行的例會。
    const asOf=end<day?end:day;
    // 先算得出結果才入檔。
    const result=await analyse({month,asOf,current,imports:await getImports()});
    const saved=await saveUpload({bytes,sha256:await sha256(bytes),period:{start,end},month,asOf,filename:String(files[0]?.name||"").slice(0,200),context});
    return{...result,uploaded:true,importedAt:saved?.imported_at||null};
  };
}
