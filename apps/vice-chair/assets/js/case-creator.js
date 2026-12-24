(function () {
  const KEY = window.FulianCaseDomain.TASK_STORAGE_KEY;
  const config = FulianAuth.getConfig();
  const session = FulianAuth.getSession();
  const calendar = window.FulianCalendarDomain;
  const committee = [config.vpName, ...config.committee];
  const types = {
    renewal: { label: "終期輔導（續約）", stage: "待進行終期輔導", form: "terminal-form.html", existing: true },
    new: { label: "新會員訪談", stage: "待進行新會員訪談", form: "new-member-form.html" },
    industry: { label: "轉換行業別訪談", stage: "待進行轉換訪談", form: "industry-change-form.html", existing: true },
    midterm: { label: "期中關懷", stage: "待進行期中關懷", form: "midterm-form.html", existing: true },
    departure: { label: "離會訪談", stage: "待進行離會訪談", form: "departure-form.html", existing: true },
    special: { label: "特定會員關懷", stage: "待進行會員關懷", form: "member-care.html", existing: true },
  };
  let members = [];
  let departureMembers = [];
  let openRequest = 0;
  const esc = value => String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
  const local = () => {
    const now = new Date(), parts = calendar.taipeiParts(now);
    return calendar.dateTimeAfterDays(now, 1, { hour: parts.hour, minute: parts.minute });
  };

  function html() {
    return `<div class="case-create-modal" id="caseCreateModal" hidden>
      <div class="case-create-dialog">
        <div class="case-create-head">
          <div><small>CREATE CASE</small><h2>建立會員案件</h2><p>建立後立即加入「進行中案件」，每案使用獨立草稿與流程紀錄。</p></div>
          <button type="button" id="closeCaseCreate">×</button>
        </div>
        <form id="caseCreateForm">
          <div class="case-create-fields">
            <label>案件類型<select id="createType">${Object.entries(types).map(([value, item]) => `<option value="${value}">${item.label}</option>`).join("")}</select></label>
            <label>排定日期與時間<input id="createDate" type="datetime-local" required></label>
            <label id="createMemberField" hidden>申請者姓名<input id="createMember" autocomplete="off" placeholder="請填 PALMS 登錄姓名，勿加英文名"></label>
            <div id="createExistingMemberField" class="member-picker"><label>搜尋會員<input id="createMemberSearch" type="search" autocomplete="off" placeholder="輸入姓名或專業類別" aria-controls="createExistingMember" aria-describedby="createMemberCount"></label><label>會員<select id="createExistingMember" aria-describedby="createMemberCount"></select></label><small id="createMemberCount" role="status" aria-live="polite"></small></div>
            <label id="createDepartureMemberField" hidden>離會訪談對象<select id="createDepartureMember"></select><small>可選現任會員或歷史離會會員；補訪不會恢復會員資格。</small></label>
            <label>專業類別<input id="createProfession" placeholder="新會員請手動填寫"></label>
            <label>主要負責人<select id="createLead">${committee.map(name => `<option value="${esc(name)}">${esc(name)}${name === config.vpName ? "（副主席）" : ""}</option>`).join("")}</select></label>
            <label>優先程度<select id="createPriority"><option value="normal">一般</option><option value="high">高優先</option></select></label>
            <fieldset class="full"><legend>陪訪人員（選填，最多兩位）</legend><div class="companions" id="createCompanions"></div></fieldset>
            <label class="full">案件備註<textarea id="createNotes" rows="3" placeholder="訪談前需要準備或確認的事項"></textarea></label>
          </div>
          <div class="case-create-foot"><button type="button" class="cancel" id="cancelCaseCreate">取消</button><button type="submit" class="start">建立案件並開始</button></div>
        </form>
      </div>
    </div>`;
  }

  function renderCompanions() {
    const lead = document.querySelector("#createLead").value;
    document.querySelector("#createCompanions").innerHTML = committee
      .filter(name => name !== lead)
      .map(name => `<label><input type="checkbox" value="${esc(name)}">${esc(name)}</label>`)
      .join("");
    document.querySelectorAll("#createCompanions input").forEach(input => {
      input.onchange = () => {
        const checked = [...document.querySelectorAll("#createCompanions input:checked")];
        if (checked.length > 2) input.checked = false;
      };
    });
  }

  function memberOptionValue(member) { return member.memberId || member.name; }

  function selectedExistingMember() {
    const value = document.querySelector("#createExistingMember").value;
    return members.find(item => memberOptionValue(item) === value);
  }

  function renderExistingMembers(selectedValue = document.querySelector("#createExistingMember").value) {
    const query = document.querySelector("#createMemberSearch").value.trim().toLocaleLowerCase();
    const matches = members.filter(item => !query || `${item.name} ${item.profession}`.toLocaleLowerCase().includes(query));
    const select = document.querySelector("#createExistingMember");
    select.innerHTML = `<option value="">${matches.length ? "請點選會員" : "沒有符合的會員"}</option>${matches.map(item => `<option value="${esc(memberOptionValue(item))}">${esc(item.name)}・${esc(item.profession || "專業類別待補")}</option>`).join("")}`;
    select.value = matches.some(item => memberOptionValue(item) === selectedValue) ? selectedValue : "";
    document.querySelector("#createMemberCount").textContent = matches.length ? `共 ${matches.length} 位現任會員可選，請由下拉選單點選。` : (members.length ? "找不到符合的現任會員，請調整或清除搜尋。" : "目前沒有可選的現任會員，請先核對會員名單。");
    syncProfession();
  }

  function syncProfession() {
    const type = document.querySelector("#createType").value;
    const found = type === "departure"
      ? departureMembers.find(item => item.memberId === document.querySelector("#createDepartureMember").value)
      : types[type]?.existing ? selectedExistingMember()
        : members.find(item => item.name === document.querySelector("#createMember").value.trim());
    if (found || types[type]?.existing) document.querySelector("#createProfession").value = found?.profession || "";
  }

  function renderDepartureMembers(selectedMemberId = "") {
    const select = document.querySelector("#createDepartureMember");
    const active = departureMembers.filter(item => item.status === "active");
    const departed = departureMembers.filter(item => item.status === "departed");
    select.innerHTML = `<option value="">請選擇訪談對象</option>${active.length ? `<optgroup label="現任會員">${active.map(item => `<option value="${esc(item.memberId)}">${esc(item.name)}・${esc(item.profession || "未設定專業別")}</option>`).join("")}</optgroup>` : ""}${departed.length ? `<optgroup label="歷史離會會員">${departed.map(item => `<option value="${esc(item.memberId)}">${esc(item.name)}・${esc(item.profession || "未設定專業別")}（已離會）</option>`).join("")}</optgroup>` : ""}`;
    if (selectedMemberId && departureMembers.some(item => item.memberId === selectedMemberId)) select.value = selectedMemberId;
    syncProfession();
  }

  function configureMemberField(selectedMemberId = "") {
    const type = document.querySelector("#createType").value;
    const isDeparture = type === "departure", isExisting = Boolean(types[type]?.existing) && !isDeparture;
    document.querySelector("#createMemberField").hidden = isDeparture || isExisting;
    document.querySelector("#createMember").required = !isDeparture && !isExisting;
    document.querySelector("#createExistingMemberField").hidden = !isExisting;
    document.querySelector("#createExistingMember").required = isExisting;
    document.querySelector("#createDepartureMemberField").hidden = !isDeparture;
    document.querySelector("#createDepartureMember").required = isDeparture;
    document.querySelector("#createProfession").placeholder = type === "new" ? "請依申請資料填寫" : "選擇會員後自動帶入";
    if (isDeparture) renderDepartureMembers(selectedMemberId);
    else if (isExisting) renderExistingMembers(selectedMemberId || document.querySelector("#createExistingMember").value);
    else syncProfession();
  }

  async function open(type = "renewal", preset = {}) {
    const request = ++openRequest;
    try {
      // Read membership directly so departure interviews never depend on an analysis snapshot.
      const responseDeparture = await fetch("/api/member-departure", { cache: "no-store" });
      const departure = await responseDeparture.json();
      if (request !== openRequest) return;
      if (!responseDeparture.ok) throw new Error(departure.message || "離會訪談名單無法更新");
      if (!Array.isArray(departure.currentMembers)) throw new Error("現任會員名單格式不正確，請重新整理後再試");
      members = (departure.currentMembers || []).map(item => ({ memberId: item.memberId || item.id || "", name: item.name, profession: item.profession || "" }));
      departureMembers = [
        ...(departure.currentMembers || []).map(item => ({ ...item, status: "active" })),
        ...(departure.departed || []).map(item => ({ ...item, status: "departed" })),
      ];
    } catch (error) {
      if (request !== openRequest) return;
      alert(error.message);
      return;
    }
    const selectedType = types[type] ? type : "renewal";
    document.querySelector("#createType").value = selectedType;
    document.querySelector("#createMember").value = "";
    document.querySelector("#createMemberSearch").value = "";
    document.querySelector("#createExistingMember").innerHTML = "";
    document.querySelector("#createProfession").value = "";
    document.querySelector("#createDate").value = local();
    document.querySelector("#createLead").value = session.name && committee.includes(session.name)
      ? session.name
      : config.vpName;
    document.querySelector("#createPriority").value = "normal";
    document.querySelector("#createNotes").value = "";
    renderCompanions();
    configureMemberField(preset.memberId || "");
    document.querySelector("#caseCreateModal").hidden = false;
    (selectedType === "departure" ? document.querySelector("#createDepartureMember") : types[selectedType]?.existing ? document.querySelector("#createExistingMember") : document.querySelector("#createMember")).focus();
  }

  function close() {
    document.querySelector("#caseCreateModal").hidden = true;
    history.replaceState(null, "", "case-board.html");
  }

  async function submit(event) {
    event.preventDefault();
    const type = document.querySelector("#createType").value;
    const departureMember = type === "departure"
      ? departureMembers.find(item => item.memberId === document.querySelector("#createDepartureMember").value)
      : null;
    const existingMember = type !== "departure" && types[type]?.existing ? selectedExistingMember() : null;
    const member = departureMember?.name || existingMember?.name || (type === "new" ? document.querySelector("#createMember").value.trim() : "");
    if (!member) return;
    if (type === "departure" && !departureMember) {
      alert("請從現任或歷史離會會員名單選擇訪談對象。");
      return;
    }
    if (type !== "departure" && types[type]?.existing && !members.some(item => item.name === member)) {
      alert("此案件類型必須從正式會員名單選擇，不可手動輸入其他姓名。");
      return;
    }
    const tasks = JSON.parse(localStorage.getItem(KEY) || "[]");
    const id = window.FulianCaseDomain.createTaskId(tasks);
    const task = {
      id,
      type,
      member,
      memberRecordId: departureMember?.memberId || existingMember?.memberId || members.find(item => item.name === member)?.memberId || "",
      profession: document.querySelector("#createProfession").value.trim(),
      scheduledAt: document.querySelector("#createDate").value,
      lead: document.querySelector("#createLead").value,
      companions: [...document.querySelectorAll("#createCompanions input:checked")].map(input => input.value),
      priority: document.querySelector("#createPriority").value,
      stage: types[type].stage,
      notes: document.querySelector("#createNotes").value.trim(),
      completed: false,
      createdAt: new Date().toISOString(),
      createdBy: session.name,
    };
    tasks.push(task);
    localStorage.setItem(KEY, JSON.stringify(tasks));
    await window.FulianTaskStore.flush();
    location.href = `${types[type].form}?task=${encodeURIComponent(id)}`;
  }

  async function init() {
    await window.FulianTaskStore.ready;
    document.body.insertAdjacentHTML("beforeend", html());
    document.querySelector("#closeCaseCreate").onclick = close;
    document.querySelector("#cancelCaseCreate").onclick = close;
    document.querySelector("#caseCreateForm").onsubmit = submit;
    document.querySelector("#createType").onchange = () => { document.querySelector("#createProfession").value = ""; configureMemberField(); };
    document.querySelector("#createLead").onchange = renderCompanions;
    document.querySelector("#createMember").onchange = syncProfession;
    document.querySelector("#createExistingMember").onchange = syncProfession;
    document.querySelector("#createMemberSearch").oninput = () => renderExistingMembers();
    document.querySelector("#createMemberSearch").onkeydown = event => { if (event.key === "Enter") event.preventDefault(); };
    document.querySelector("#createDepartureMember").onchange = syncProfession;
    document.querySelector("#newCase").onclick = () => open("renewal");
    const requested = new URLSearchParams(location.search).get("new");
    const requestedMemberId = new URLSearchParams(location.search).get("memberId") || "";
    if (requested) await open(requested, { memberId: requestedMemberId });
  }

  const ready = init();
  window.FulianCaseCreator = { open, ready };
})();
