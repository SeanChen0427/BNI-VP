(function(){
  const panel=document.querySelector("#monthEnd"),session=window.FulianAuth?.getSession();
  if(!panel||!session)return;
  const D=window.FulianMonthEndDomain,$=selector=>panel.querySelector(selector);
  const status=$("#monthEndStatus"),results=$("#monthEndResults"),copyAll=$("#monthEndCopy"),upload=$("#monthEndUpload"),input=$("#monthEndFile"),
    manual=$("#monthEndManual"),text=$("#monthEndText");
  const identity=`${session.role}:${session.name}`,canUpload=session.role==="vp"||session.role==="admin";
  let current=null;
  upload.hidden=!canUpload;
  function node(tag,content,className){const item=document.createElement(tag);if(content!==undefined)item.textContent=content;if(className)item.className=className;return item;}
  async function call(options){
    const response=await fetch(`/api/month-end?identity=${encodeURIComponent(identity)}`,{cache:"no-store",...options}),data=await response.json();
    if(!response.ok)throw new Error(data.message||"月底提醒讀取失敗，請重新整理");
    if(data.schema!=="fulian.month-end.v1")throw new Error("月底提醒資料版本不相容，請重新整理");
    return data;
  }
  async function copy(content,label){
    try{await navigator.clipboard.writeText(content);manual.hidden=true;status.textContent=`已複製${label}，可直接貼到 LINE。`;}
    catch{manual.hidden=false;text.value=content;text.focus();text.select();status.textContent=`瀏覽器無法自動複製，已選取${label}文字，請手動複製。`;}
  }
  function row(member,data){
    const line=node("tr"),name=node("td"),need=node("td"),action=node("td");
    name.append(node("b",member.name));
    if(member.newMember)name.append(node("small","新會員"));
    const score=node("td",`${member.projectedTotal} 分・${D.LIGHTS[member.projectedLight]}`);
    if(member.status!=="green"&&member.droppingFromGreen)score.append(node("small","目前綠燈，不補會掉燈"));
    need.append(node("span",member.status==="green"?"維持正常出席即可":D.needText(member)));
    if(member.status==="attendance")need.append(node("small",`等效缺席 ${member.equivalentAbsence} 次，一對一、引薦、培訓全滿最高 ${member.controllableCeiling} 分`));
    if(member.needsReview)need.append(node("small","前後期報表有補登差異，請核對"));
    if(member.status!=="green"){const button=node("button","複製提醒");button.type="button";button.onclick=()=>copy(D.memberMessage(member,data),`${member.name}的提醒`);action.append(button);}
    line.append(name,score,need,action);return line;
  }
  function section(key,title,data){
    const members=data.members.filter(member=>D.group(member)===key);
    if(!members.length)return null;
    const box=node("details",undefined,"month-end-group"),wrap=node("div",undefined,"table-wrap"),table=node("table"),head=node("thead"),headRow=node("tr"),body=node("tbody");
    box.open=key==="near"||key==="attendance";
    box.append(node("summary",`${title}（${members.length} 位）`));
    headRow.append(...["會員","月底預估","還差多少","提醒"].map(label=>node("th",label)));head.append(headRow);
    body.append(...members.map(member=>row(member,data)));table.append(head,body);wrap.append(table);box.append(wrap);return box;
  }
  function render(data){
    current=data;results.replaceChildren();copyAll.disabled=true;
    if(!data.uploaded){
      status.textContent=canUpload?`尚未匯入 ${Number(data.month.slice(5))} 月 PALMS。請在最後一次例會前，匯出本月 1 日至今天的 PALMS 後匯入。`:`副主席尚未匯入 ${Number(data.month.slice(5))} 月 PALMS，匯入後會在這裡列出提醒名單。`;return;
    }
    results.append(...[["near","最後一週可衝刺"],["attendance","因出席扣分，需來賓或引薦金額"],["far","缺口較大"],["green","已達綠燈"]].map(([key,title])=>section(key,title,data)).filter(Boolean));
    copyAll.disabled=!data.members.some(member=>member.status!=="green");
    const meetings=data.remainingMeetings.length?`剩餘例會 ${data.remainingMeetings.map(D.short).join("、")}，以正常出席計`:"本月例會已全部結束";
    status.textContent=`資料至 ${D.short(data.asOf)}・${data.window.start} 至 ${data.window.end}・${meetings}。綠燈 ${data.counts.green} 位，待補 ${data.counts.gap+data.counts.attendance} 位。${data.missing.length?`本月 PALMS 查無：${data.missing.join("、")}。`:""}`;
  }
  async function load(){status.textContent="正在讀取月底提醒…";try{render(await call());}catch(error){results.replaceChildren();copyAll.disabled=true;status.textContent=error.message;}}
  function base64(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(",")[1]||"");reader.onerror=()=>reject(new Error("無法讀取檔案"));reader.readAsDataURL(file);});}
  upload.onclick=()=>input.click();
  input.onchange=async()=>{
    const file=input.files[0];if(!file)return;
    upload.disabled=true;status.textContent="正在驗證並計算…";
    try{render(await call({method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({identity,files:[{name:file.name,dataBase64:await base64(file)}]})}));}
    catch(error){status.textContent=error.message;}
    finally{upload.disabled=false;input.value="";}
  };
  copyAll.onclick=()=>current&&copy(D.summaryMessage(current),"提醒名單");
  load();
})();
