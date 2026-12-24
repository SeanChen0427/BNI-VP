import {mkdir,readFile,writeFile} from "node:fs/promises";
import path from "node:path";
import {createMonthEndApi} from "./month-end.mjs";
import {taipeiDay} from "../../bni-analysis/engine/time.mjs";

// 本機：正式鏡像＋data/month-end/ 的匯入檔；不寫入正式環境。
// data/month-end/sources.json 可補充鏡像之後才匯入正式環境的來源。
export async function localMonthEnd(request,url,context,root,body){
  const dataRoot=path.resolve(root,"data"),directory=path.join(dataRoot,"month-end"),indexFile=path.join(directory,"imports.json");
  const inside=relative=>{
    const resolved=path.resolve(root,relative);
    if(!resolved.startsWith(dataRoot+path.sep))throw new Error("本機資料路徑不正確");
    return resolved;
  };
  const readJson=async(file,fallback)=>{try{return JSON.parse(await readFile(file,"utf8"));}catch(error){if(error.code==="ENOENT")return fallback;throw error;}};
  const index=await readJson(path.join(dataRoot,"reference/current-production-mirror.json"),null);
  if(!index)throw Object.assign(new Error("本機正式鏡像不完整，請先完成鏡像核對"),{status:503});
  const mirrorDirectory=inside(index.directory);
  const mirror=await readJson(path.join(mirrorDirectory,"after.json"),{});
  const manifest=await readJson(path.join(mirrorDirectory,index.manifest||"mirror-manifest.json"),{files:[]});
  const extra=await readJson(path.join(directory,"sources.json"),{imports:[]});
  const uploads=await readJson(indexFile,[]);
  const mirrored=(mirror.imports||[]).map(row=>({...row,local:manifest.files?.find(file=>file.storagePath===row.storage_path&&file.sha256===row.sha256)?.local}));
  const people=extra.members||mirror.members||[];
  return createMonthEndApi({
    today:taipeiDay,
    getImports:async()=>[...uploads,...extra.imports,...mirrored],
    downloadReport:async row=>{
      if(!row.local)throw Object.assign(new Error("本機鏡像缺少計算來源，請先完成鏡像核對"),{status:503});
      return readFile(inside(row.local));
    },
    getRoster:async()=>people.filter(row=>row.status==="active"&&row.people?.status==="active").map(row=>row.people.display_name),
    getNewMembers:async()=>(extra.provisional||mirror.provisional||[]).filter(row=>row.status==="pending_palms").map(row=>row.display_name),
    saveUpload:async({bytes,sha256,period,month,asOf,filename})=>{
      await mkdir(directory,{recursive:true,mode:0o700});
      const name=`palms_${month}_${Date.now()}.xls`,record={id:name,report_type:"other",period_start:period.start,period_end:period.end,sha256,local:`data/month-end/${name}`,imported_at:new Date().toISOString(),metadata:{category:"monthEnd",reportMonth:month,asOf,originalFilename:filename}};
      await writeFile(path.join(directory,name),bytes,{mode:0o600});
      await writeFile(indexFile,JSON.stringify([record,...uploads],null,2),{mode:0o600});
      return record;
    },
  })(request,url,context,body);
}
