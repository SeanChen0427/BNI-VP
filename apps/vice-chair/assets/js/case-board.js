(async function () {
  await window.FulianTaskStore.ready;
  await window.FulianCaseStateStore.ready;
  const domain = window.FulianCaseDomain;
  const calendar = window.FulianCalendarDomain;
  const TASK_KEY = domain.TASK_STORAGE_KEY;
  const session = FulianAuth.getSession();
  const authConfig = FulianAuth.getConfig();
  const committee = [authConfig.vpName, ...authConfig.committee];
  const canDelete = session.role === "vp" || session.role === "admin";
  const canViewArchive = session.role === "vp" || session.role === "admin";
  window.addEventListener("fulian:storage-cleanup-warning",event=>{
    alert(`案件資料已刪除，但有 ${event.detail?.count||1} 個伺服器 Word 檔暫時清理失敗。系統已保留待處理紀錄，不會靜默忽略。`);
  });
  const typeMap = {
    renewal: { label: "續約", icon: "續", form: "terminal-form.html", flow: true },
    new: { label: "新會員", icon: "新", form: "new-member-form.html", flow: true },
    midterm: { label: "期中輔導", icon: "中", form: "midterm-form.html", flow: false },
    industry: { label: "轉行業別", icon: "轉", form: "industry-change-form.html", flow: true },
    departure: { label: "離會訪談", icon: "離", form: "departure-form.html", flow: false },
    special: { label: "特定關懷", icon: "關", form: "member-care.html" }
  };
  const stages = ["active", "waiting", "interview", "assessment", "feedback", "vote", "advisor", "closed"];
  const labels = {
    active: "全部工作中",
    waiting: "待安排訪談",
    interview: "訪談進行中",
    assessment: "待內部評估",
    feedback: "待回饋",
    vote: "投票中",
    advisor: "待董顧",
    closed: "已結案"
  };

  let filter = location.hash.replace("#", "") || "active";
  if (filter === "draft") filter = "interview";
  if (!stages.includes(filter)) filter = "active";
  let query = "";
  let pendingDeleteId = null;
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);

  function loadTasks() {
    try {
      const value = JSON.parse(localStorage.getItem(TASK_KEY) || "[]");
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  }

  function workflow(id) {
    return domain.readWorkflow(localStorage, id);
  }

  function scheduledTime(value) {
    return calendar.toInstant(value)?.getTime() ?? Date.UTC(2999, 0, 1);
  }

  function draftKey(task) {
    return domain.draftStorageKey(task);
  }

  function hasDraft(task) {
    const key = draftKey(task);
    return key && Boolean(localStorage.getItem(key));
  }

  function stageOf(task, state) {
    return domain.stageOf(task, state, hasDraft(task));
  }

  function stageText(task, state, stage) {
    if (stage === "closed") return "已結案存檔";
    if (task.handoverPending) return "換屆待新任指派";
    if (!domain.requiresInterviewForm(task)) return task.stage || "待開始關懷";
    if (stage === "advisor") {
      if (state?.resultAnnouncementSent) return "公告已發布・待結案";
      if (state?.advisorStatus === "confirmed") return "董顧已確認・待公告或結案";
      return state?.advisorStatus === "returned" ? "董顧退回補件" : "等待董顧確認";
    }
    if (stage === "vote") return `投票中・已投 ${domain.voteCount(state)} 票`;
    if (stage === "feedback") return `回饋中・已收 ${Object.values(state?.feedback || {}).filter(value => String(value).trim()).length} 份`;
    if (stage === "assessment") return "會員訪談已保存・待委員會內部評估";
    if (stage === "interview") return "訪談草稿進行中";
    return "尚未開始訪談";
  }

  function stageDetail(task, stage) {
    if (task.handoverPending) {
      const original = (task.handoverOriginalAssignments || []).map(item => item.name).filter(Boolean);
      return `保留原指派：${original.join("、") || [task.lead, ...(task.companions || [])].filter(Boolean).join("、") || "未記錄"}`;
    }
    return stage === "closed" ? "案件流程已完成" : task.stage || "尚未設定階段";
  }

  function due(task) {
    if (!task.scheduledAt) return { label: "未排日期", overdue: false };
    const date = calendar.toInstant(task.scheduledAt);
    const parts = calendar.taipeiParts(task.scheduledAt);
    if (!date || !parts) return { label: "排定時間格式錯誤", overdue: false };
    const overdue = date < new Date() && !domain.isClosed(task, workflow(task.id));
    return {
      label: `${parts.month}/${parts.day} ${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`,
      overdue
    };
  }

  function records() {
    return loadTasks().map(task => {
      const state = workflow(task.id);
      return { task, state, stage: stageOf(task, state) };
    });
  }

  function counts(list) {
    const pipeline = list.filter(({ task }) => domain.requiresInterviewForm(task));
    return Object.fromEntries(stages.map(stage => [
      stage,
      stage === "active"
        ? list.filter(item => item.stage !== "closed").length
        : stage === "closed"
          ? list.filter(item => item.stage === stage).length
          : pipeline.filter(item => item.stage === stage).length
    ]));
  }

  function renderSummary(list) {
    const count = counts(list);
    $("#summary").innerHTML = [
      ["待安排訪談", count.waiting],
      ["訪談進行中", count.interview],
      ["等待委員回饋", count.feedback],
      ["投票中", count.vote],
      ["等待董顧確認", count.advisor]
    ].map(([label, number]) => `<article><small>${label}</small><strong>${number}</strong></article>`).join("");
  }

  function renderTabs(list) {
    const count = counts(list);
    $("#stageTabs").innerHTML = stages.map(stage => `<button data-stage="${stage}" class="${filter === stage ? "active" : ""}">${labels[stage]} ${count[stage]}</button>`).join("");
    $("#stageTabs").querySelectorAll("button").forEach(button => {
      button.onclick = () => {
        filter = button.dataset.stage;
        location.hash = filter;
        render();
      };
    });
  }

  function card({ task, state, stage }) {
    const management = domain.decisionManagement(task, session, authConfig);
    const canManageDecision = management.canManage;
    const type = typeMap[task.type] || typeMap.special;
    const deadline = due(task);
    const people = [task.lead, ...(task.companions || [])].filter(Boolean);
    const form = `${stage === "assessment" ? domain.documentPackSpec(task.type).assessmentPage : type.form}?task=${encodeURIComponent(task.id)}`;
    const flow = `case-workflow.html?case=${encodeURIComponent(task.id)}`;
    const feedbackStarted = type.flow && Boolean(
      state?.wordSaved || state?.feedbackNotified || domain.hasFeedback(state)
    );
    const participation = domain.feedbackParticipation(
      task,
      state,
      session.name,
      committee
    );
    const feedbackBadge = feedbackStarted && participation.status !== "not-eligible"
      ? `<span class="personal-feedback ${participation.status}">${
          participation.status === "submitted"
            ? "你已回饋"
            : participation.status === "recused"
              ? "你需迴避"
              : "待你回饋"
        }</span>`
      : "";
    const formAction = stage !== "closed" && !task.handoverPending
      ? `<a href="${form}">${stage === "assessment" ? "填寫內部評估" : stage === "waiting" || stage === "interview" ? (hasDraft(task) ? "繼續填寫" : "開啟訪談") : "查看訪談表"}</a>`
      : "";
    const archiveAction = stage === "closed" && canViewArchive
      ? `<a class="main" href="case-archive.html?case=${encodeURIComponent(task.id)}">查看結案資料</a>`
      : "";
    const decisionStage = type.flow && ["feedback", "vote", "advisor"].includes(stage);
    const decisionAnchor = stage === "feedback"
      ? "#feedbackSection"
      : stage === "vote"
        ? "#voteSection"
        : "#resultSection";
    const decisionLabel = stage === "feedback"
      ? participation.status === "pending"
        ? "填寫我的回饋"
        : canManageDecision
          ? "處理委員回饋"
          : "查看回饋進度"
      : stage === "vote"
        ? canManageDecision
          ? "處理委員投票"
          : participation.status === "recused"
            ? "查看委員投票"
            : "進入委員投票"
        : state?.resultAnnouncementSent
          ? "完成案件結案"
          : state?.advisorStatus === "confirmed"
            ? "處理公告與結案"
            : "處理董顧確認";
    const decisionAction = decisionStage
      && !task.handoverPending
      && feedbackStarted
      && !management.recused
      && (stage !== "advisor" || canManageDecision)
      ? `<a class="main" href="${flow}${decisionAnchor}">${decisionLabel}</a>`
      : "";
    const handoverAction = task.handoverPending && canDelete
      ? '<a class="main" href="index.html#cases">前往集中指派</a>'
      : "";
    return `<article class="case-card">
      <div class="case-main"><span class="type-icon">${type.icon}</span><div><strong>${esc(task.member)}</strong><small>${type.label}・${esc(task.profession || "專業類別待補")}</small></div></div>
      <div class="stage"><span class="pill ${stage}">${stageText(task, state, stage)}</span>${feedbackBadge}<small>${esc(stageDetail(task, stage))}</small></div>
      <div class="owner"><strong>${esc(task.lead || "未指派")}</strong><small>${people.length > 1 ? `＋${people.length - 1} 位陪訪` : "主要負責人"}</small></div>
      <div class="deadline ${deadline.overdue ? "overdue" : ""}"><time>${deadline.label}</time><small>${stage === "closed" ? "原排定時間" : deadline.overdue ? "已逾期" : "排定時間"}</small></div>
      <div class="actions">
        ${formAction}
        ${decisionAction}
        ${archiveAction}
        ${handoverAction}
        ${canDelete && task.type === "new" && stage !== "closed" ? `<a href="settings.html?correct=${encodeURIComponent(task.id)}">更正資料</a>` : ""}
        ${canDelete && stage !== "closed" ? `<button type="button" data-delete="${esc(task.id)}">刪除</button>` : ""}
      </div>
    </article>`;
  }

  function openDeleteDialog(id) {
    if (!canDelete) return;
    const task = loadTasks().find(item => item.id === id);
    if (!task) return;
    pendingDeleteId = id;
    $("#deleteCaseName").textContent = `${task.member}・${(typeMap[task.type] || typeMap.special).label}`;
    $("#deleteModal").hidden = false;
    $("#confirmDelete").focus();
  }

  function closeDeleteDialog() {
    pendingDeleteId = null;
    $("#deleteModal").hidden = true;
  }

  async function deleteAttachment(id) {
    try {
      const database = await new Promise((resolve, reject) => {
        const request = indexedDB.open("fulian-case-files", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("files");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise((resolve, reject) => {
        const transaction = database.transaction("files", "readwrite");
        transaction.objectStore("files").delete(id);
        transaction.oncomplete = resolve;
        transaction.onerror = () => reject(transaction.error);
      });
      database.close();
    } catch (error) {
      console.warn("案件附件清除失敗", error);
    }
  }

  async function confirmDelete() {
    if (!canDelete || !pendingDeleteId) return;
    const id = pendingDeleteId;
    const tasks = loadTasks();
    const task = tasks.find(item => item.id === id);
    if (!task) {
      closeDeleteDialog();
      render();
      return;
    }
    const button = $("#confirmDelete");
    button.disabled = true;
    try {
      await window.FulianTaskStore.remove(id);
      await deleteAttachment(id);
      closeDeleteDialog();
      render();
    } catch (error) {
      alert(error.message || "案件刪除失敗，伺服器資料未變更");
    } finally {
      button.disabled = false;
    }
  }

  function bindDeleteDialog() {
    $("#cancelDelete").onclick = closeDeleteDialog;
    $("#confirmDelete").onclick = confirmDelete;
    $("#deleteModal").onclick = event => {
      if (event.target.id === "deleteModal") closeDeleteDialog();
    };
    addEventListener("keydown", event => {
      if (event.key === "Escape" && !$("#deleteModal").hidden) closeDeleteDialog();
    });
  }

  function render() {
    const all = records();
    const visible = all
      .filter(item => filter === "active"
        ? item.stage !== "closed"
        : filter === "closed"
          ? item.stage === "closed"
          : domain.requiresInterviewForm(item.task) && item.stage === filter)
      .filter(({ task }) => !query || [task.member, task.profession, task.lead, ...(task.companions || [])].join(" ").toLowerCase().includes(query));
    renderSummary(all);
    renderTabs(all);
    $("#caseList").innerHTML = visible.length
      ? visible.sort((a, b) => scheduledTime(a.task.scheduledAt) - scheduledTime(b.task.scheduledAt)).map(card).join("")
      : `<div class="empty"><b>這個階段目前沒有案件</b><span>從首頁排定工作後，每一案會自動出現在這裡。</span></div>`;
    $("#caseList").querySelectorAll("[data-delete]").forEach(button => {
      button.onclick = () => openDeleteDialog(button.dataset.delete);
    });
  }

  $("#search").oninput = event => {
    query = event.target.value.trim().toLowerCase();
    render();
  };
  addEventListener("hashchange", () => {
    filter = location.hash.replace("#", "") || "active";
    if (filter === "draft") filter = "interview";
    if (!stages.includes(filter)) filter = "active";
    render();
  });
  bindDeleteDialog();
  render();
})();
