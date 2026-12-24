(function(root,factory){
  const api=factory();
  if(typeof module==="object"&&module.exports)module.exports=api;
  root.FulianMonthEndDomain=api;
})(typeof globalThis!=="undefined"?globalThis:this,function(){
  const LIGHTS={green:"綠燈",yellow:"黃燈",red:"紅燈",black:"黑燈"};
  const HIGH_WORKLOAD=12;
  const short=day=>{const [,month,date]=String(day).split("-").map(Number);return`${month}/${date}`;};
  function actionParts(member){
    const a=member.actions||{};
    return[a.oneToOne&&`一對一 ${a.oneToOne} 次`,a.referral&&`提供引薦 ${a.referral} 筆`,a.education&&`培訓 ${a.education} 分`].filter(Boolean);
  }
  function alternativeParts(member){
    const m=member.metrics;
    return(member.alternatives||[]).map(item=>{
      const target=Number(String(item.condition).match(/累計(?:來賓|交易) ([\d.]+)/)?.[1]||0);
      return item.item==="visitor"?`來賓 ${Math.max(0,target-m.visitors)} 位`:`引薦金額 ${Math.max(0,target*10000-m.tyfcb).toLocaleString("zh-TW")} 元`;
    });
  }
  function group(member){
    if(member.status!=="gap")return member.status;
    return member.actions.oneToOne>HIGH_WORKLOAD||member.actions.referral>HIGH_WORKLOAD?"far":"near";
  }
  function deadline(data){
    const last=data.remainingMeetings.at(-1);
    return last?`${short(last)} 例會前`:"月底前";
  }
  function needText(member){
    const basic=actionParts(member).join("、"),extra=alternativeParts(member).join("、");
    return member.status==="attendance"&&extra?`${basic?`${basic}，另加`:""}${extra}`:basic;
  }
  function memberMessage(member,data){
    const month=Number(data.month.slice(5));
    const lines=[`${member.name} 您好，提醒您 ${month} 月燈號的進度（資料至 ${short(data.asOf)}）：`,`目前預估 ${member.projectedTotal} 分，距離綠燈 70 分還差 ${member.gap} 分。`,`${deadline(data)}完成並登錄以下項目，就有機會上綠燈：`];
    for(const part of[...actionParts(member),...(member.status==="attendance"?alternativeParts(member):[])])lines.push(`・${part}`);
    if(member.status==="attendance")lines.push("（因出席項目已有扣分，需要來賓或引薦金額一起補上）");
    lines.push("需要協助安排一對一或培訓，隨時跟我說。");
    return lines.join("\n");
  }
  function summaryMessage(data){
    const month=Number(data.month.slice(5)),lines=[`【${month} 月綠燈提醒名單】資料至 ${short(data.asOf)}`,`請會員委員於 ${deadline(data)}協助提醒：`];
    for(const [key,title]of[["near","最後一週可衝刺"],["far","缺口較大"],["attendance","因出席扣分，需來賓或引薦金額"]]){
      const members=data.members.filter(member=>group(member)===key);
      if(members.length)lines.push("",`${title}（${members.length} 位）`,...members.map(member=>`・${member.name}（${member.projectedTotal} 分）：${needText(member)}`));
    }
    return lines.join("\n");
  }
  return{LIGHTS,short,group,needText,deadline,memberMessage,summaryMessage};
});
