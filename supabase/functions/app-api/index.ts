import { parsePalmsText, parseExpiryText, parseTenureText } from "../../../apps/bni-analysis/engine/parse-reports.mjs";
import { parseAuditWeekText, combineAuditWeeks } from "../../../apps/bni-analysis/engine/audit.mjs";
import { buildAnalysisFromParsed } from "../../../apps/bni-analysis/engine/analyze.mjs";
import { resolveRenewalCaseCompletions } from "../../../apps/bni-analysis/engine/renewal-case-completions.mjs";
import { renderDashboard } from "../../../apps/bni-analysis/engine/render-dashboard.mjs";
import { projectCurrentRoster } from "../../../apps/bni-analysis/engine/current-roster.mjs";
import { averageMetrics, averagePalmsMetrics, enrichPublishedMemberData, hasCompletePublishedMemberData, normalizedPalmsMetrics, parseBniDashboard } from "../../../apps/vice-chair/bni-bridge.mjs";
import "../../../apps/vice-chair/core/calendar-domain.js";
import "../../../apps/vice-chair/core/attendance-domain.js";
import "../../../apps/vice-chair/core/accountability-email-domain.js";
import "../../../apps/vice-chair/core/message-template-domain.js";
import "../../../apps/vice-chair/core/annual-handover-domain.js";
import { rawReportObjectPath } from "./storage-object-key.mjs";
import { matchPendingToPalms } from "./palms-name-match.mjs";
import { loadAttendanceHistory } from "./attendance-history.mjs";
import { createTrainingCatalogApi } from "../_shared/training-catalog-sync.mjs";
import { createRenewalFoundationsApi } from "./renewal-foundations.mjs";
import { createFoundationMeasurements } from "./foundation-measurements.mjs";
import { createRenewalDocumentSaver, renewalWorkflow, renewalStorageObjects, canReadRenewalAssessment, renewalFingerprintSource, DOCUMENT_KINDS } from "../../../apps/vice-chair/services/renewal-documents.mjs";
import { createInterviewTemplateApi } from "../../../apps/vice-chair/services/interview-template-api.mjs";
import { createMonthlyAwardsApi } from "../../../apps/vice-chair/services/monthly-awards.mjs";
import { createMonthEndApi } from "../../../apps/vice-chair/services/month-end.mjs";
import { createPartnerReportsApi } from "../../../apps/vice-chair/services/partner-reports.mjs";
import { createMemberInteractionsApi } from "../../../apps/vice-chair/services/member-interactions.mjs";
import {
  buildCaseFeedbackNoticeText,
  buildCaseResultAnnouncementMessage,
  buildCaseVoteNoticeText,
  buildLineAttendanceMessage,
  buildLineMentionAllMessage,
  caseFeedbackNoticeFingerprintSource,
  caseResultAnnouncementFingerprintSource,
  caseVoteNoticeFingerprintSource,
  lineAttendanceFingerprintSource,
} from "./line-message.mjs";
import {
  LINE_REMINDER_KEYS,
  isOpportunisticReminder,
  nextRuleOccurrence,
  reminderRouteKey,
  validateReminderUpdate,
} from "../_shared/line-reminder-domain.mjs";
import { buildCommitteeWorkDigest } from "../_shared/committee-work-digest.mjs";
import {
  LINE_OA_CHANNELS,
  lineChannelForRoute,
  lineChannelLabel,
  normalizeLineChannel,
} from "../_shared/line-channel-domain.mjs";
import {
  buildVoteCallText,
  voteCallFingerprintSource,
} from "../_shared/case-vote-call-domain.mjs";
import {
  buildFeedbackCallText,
  feedbackCallFingerprintSource,
} from "../_shared/case-feedback-call-domain.mjs";

const ALLOWED_ORIGINS = new Set([
  "https://seanchen0427.github.io",
  "http://127.0.0.1:4173",
  "http://localhost:4173",
]);
const PROVIDERS = ["openai", "gemini", "anthropic"] as const;
const MODELS = {
  openai: "gpt-5.6-luna",
  gemini: "gemini-3.5-flash",
  anthropic: "claude-sonnet-5",
} as const;
const DEFAULT_GEMINI_REVIEW_MODEL = "gemini-3.6-flash";
const GEMINI_REVIEW_MODELS = new Set([
  "gemini-3.6-flash",
  "gemini-3.5-flash",
  "gemini-3.5-flash-lite",
  "gemini-2.5-pro",
]);
const GEMINI_EDGE_TOTAL_BUDGET_MS = 110_000;
const GEMINI_FLASH_ATTEMPT_TIMEOUT_MS = 32_000;
const GEMINI_PRO_ATTEMPT_TIMEOUT_MS = 100_000;
const GEMINI_MIN_ATTEMPT_MS = 5_000;
const GEMINI_MAX_ATTEMPTS = 3;
const REVIEW_MAX_TOKENS = 6000;
const SYSTEM_ADMIN_NAME = "系統開發人員 Admin";
const calendarDomain = (globalThis as any).FulianCalendarDomain;
const attendanceDomain = (globalThis as any).FulianAttendanceDomain;
const accountabilityEmailDomain = (globalThis as any).FulianAccountabilityEmailDomain;
const messageTemplateDomain = (globalThis as any).FulianMessageTemplateDomain;
const annualHandoverDomain = (globalThis as any).FulianAnnualHandoverDomain;

type Provider = typeof PROVIDERS[number];
type Context = {
  authorization: string;
  userId: string;
  role: "admin" | "vp" | "committee";
  identity: string;
  name: string;
  personId: string;
};

function cors(request: Request) {
  const origin = request.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.has(origin) ? origin : "https://seanchen0427.github.io",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Vary": "Origin",
  };
}

function respond(request: Request, status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(request), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

function lineAccessToken(oaChannel: string) {
  if (oaChannel === LINE_OA_CHANNELS.COMMITTEE) {
    return Deno.env.get("LINE_COMMITTEE_CHANNEL_ACCESS_TOKEN") || "";
  }
  if (oaChannel === LINE_OA_CHANNELS.VICE_CHAIR) {
    return Deno.env.get("LINE_CHANNEL_ACCESS_TOKEN") || "";
  }
  return "";
}

async function serviceFetch(path: string, options: RequestInit = {}) {
  const response = await fetch(`${supabaseUrl}${path}`, {
    ...options,
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      ...(options.headers || {}),
    },
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.message || payload.error || payload.hint || `Supabase HTTP ${response.status}`);
  }
  return response;
}

async function db(path: string, options: RequestInit = {}) {
  const response = await serviceFetch(`/rest/v1/${path}`, options);
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Supabase 回應格式不正確：HTTP ${response.status}`);
  }
}

async function ensurePerson(name: string) {
  const rows = await db(`people?display_name=eq.${encodeURIComponent(name)}&select=id,display_name,status&limit=1`);
  if (rows?.[0]) return rows[0];
  const created = await db("people", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify({ display_name: name, notes: "系統共用管理身分" }),
  });
  return created[0];
}

async function authenticate(request: Request, identity: string): Promise<Context> {
  const authorization = request.headers.get("authorization") || "";
  if (!authorization.startsWith("Bearer ")) throw Object.assign(new Error("請先登入"), { status: 401 });
  const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: authorization },
  });
  const user = await userResponse.json().catch(() => ({}));
  if (!userResponse.ok || !user.id) throw Object.assign(new Error("登入工作階段無效或已逾時"), { status: 401 });
  const accounts = await db(`app_accounts?auth_user_id=eq.${encodeURIComponent(user.id)}&select=role,enabled&limit=1`);
  const account = accounts?.[0];
  if (!account?.enabled) throw Object.assign(new Error("此帳號未啟用"), { status: 403 });
  try {
    await db("rpc/edge_apply_due_committee_handoffs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
  } catch (error) {
    console.error("年度換屆自動生效失敗，保留既有資料並等待 Admin 修正排程", error);
  }
  const match = String(identity || "").match(/^(admin|vp|committee):(.{1,100})$/u);
  if (!match || match[1] !== account.role) throw Object.assign(new Error("登入身份與帳號角色不一致"), { status: 403 });
  const role = account.role as Context["role"];
  const name = match[2].trim();
  let person;
  if (role === "admin") {
    if (name !== SYSTEM_ADMIN_NAME) throw Object.assign(new Error("Admin 身份不正確"), { status: 403 });
    person = await ensurePerson(SYSTEM_ADMIN_NAME);
  } else {
    const people = await db(`people?display_name=eq.${encodeURIComponent(name)}&status=eq.active&select=id,display_name&limit=1`);
    person = people?.[0];
    if (!person) throw Object.assign(new Error("登入姓名不在有效名單"), { status: 403 });
    const today = taipeiDay();
    const terms = await db(`committee_terms?person_id=eq.${person.id}&role=eq.${role}&status=eq.active&starts_on=lte.${today}&or=(ends_on.is.null,ends_on.gte.${today})&select=id&limit=1`);
    if (!terms?.length) throw Object.assign(new Error("登入姓名不具當期角色"), { status: 403 });
  }
  return { authorization, userId: user.id, role, identity, name, personId: person.id };
}

function leadership(context: Context) {
  if (!["admin", "vp"].includes(context.role)) throw Object.assign(new Error("只有副主席或 Admin 可以執行此操作"), { status: 403 });
}

async function requestBody(request: Request) {
  const size = Number(request.headers.get("content-length") || 0);
  if (size > 25 * 1024 * 1024) throw Object.assign(new Error("上傳內容超過 25MB"), { status: 413 });
  return request.json().catch(() => ({}));
}

function routePath(url: URL) {
  const index = url.pathname.indexOf("/api/");
  return index >= 0 ? url.pathname.slice(index) : url.pathname.replace(/^\/app-api/, "");
}

function isoDay(date: Date) {
  return date.toISOString().slice(0, 10);
}

function taipeiDay(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function monthWindow(offsetMonths: number, countMonths: number) {
  const [year, month] = taipeiDay().split("-").map(Number);
  const end = new Date(Date.UTC(year, month - 1 + offsetMonths + 1, 0));
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - countMonths + 1, 1));
  return { start: isoDay(start), end: isoDay(end), month: isoDay(start).slice(0, 7) };
}

function monthWindowForReportMonth(reportMonth: string, countMonths: number) {
  const match = /^(\d{4})-(\d{2})$/.exec(reportMonth);
  if (!match) throw new Error("報表月份格式不正確");
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) throw new Error("報表月份格式不正確");
  const end = new Date(Date.UTC(year, month, 0));
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - countMonths + 1, 1));
  return { start: isoDay(start), end: isoDay(end), month: reportMonth };
}

function analysisCycle() {
  const cycle = calendarDomain?.monthlyAnalysisCycle?.(taipeiDay());
  if (!cycle?.active?.reportMonth) throw new Error("無法判定月度分析週期");
  return cycle;
}

// 正式作業永遠在每月 1 日切換；月末只額外開放下一月份的預備資料，不取代目前月份。
function operationalReportWindows(requestedReportMonth = "") {
  const cycle = analysisCycle();
  const allowed = [cycle.active, cycle.preparation].filter(Boolean);
  const selected = requestedReportMonth
    ? allowed.find((item: any) => item.reportMonth === requestedReportMonth)
    : cycle.active;
  if (!selected) throw new Error(`報表月份 ${requestedReportMonth || "不明"} 尚未開放；正式月份為 ${cycle.active.reportMonth}`);
  const reportMonth = selected.reportMonth;
  return {
    monthly: monthWindowForReportMonth(reportMonth, 1),
    half: monthWindowForReportMonth(reportMonth, 6),
    annual: monthWindowForReportMonth(reportMonth, 12),
    reportMonth,
    meetingMonth: selected.meetingMonth,
    effectiveOn: selected.effectiveOn,
    phase: selected.phase,
  };
}

function reportWindowEnding(periodEnd: string, countMonths: number) {
  const end = new Date(`${periodEnd}T00:00:00Z`);
  if (Number.isNaN(end.getTime())) throw new Error("分析快照期間不正確");
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - countMonths + 1, 1));
  return { start: isoDay(start), end: periodEnd };
}

function expectedAuditWeeks(start: string, end: string) {
  let count = 0;
  const date = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  while (date <= last) {
    if (date.getUTCDay() === 2) count += 1;
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return count;
}

async function reportImports() {
  return db("report_imports?select=*&order=imported_at.desc");
}

const monthlyAwardsApi = createMonthlyAwardsApi({
  getImports: reportImports,
  downloadReport: async (row: any) => {
    const response = await serviceFetch(`/storage/v1/object/authenticated/${row.storage_bucket}/${row.storage_path}`);
    return new Uint8Array(await response.arrayBuffer());
  },
  getRoster: async () => {
    const rows = await db("members?status=eq.active&people.status=eq.active&select=people!inner(display_name,status)");
    return rows.map((row: any) => row.people.display_name);
  },
});

// 月底提醒匯入以 report_type=other、category=monthEnd 保存，不會被當成正式單月或半年報表。
const monthEndApi = createMonthEndApi({
  today: () => taipeiDay(),
  getImports: reportImports,
  downloadReport: async (row: any) => {
    const response = await serviceFetch(`/storage/v1/object/authenticated/${row.storage_bucket}/${row.storage_path}`);
    return new Uint8Array(await response.arrayBuffer());
  },
  getRoster: async () => {
    const rows = await db("members?status=eq.active&people.status=eq.active&select=people!inner(display_name,status)");
    return rows.map((row: any) => row.people.display_name);
  },
  getNewMembers: async () => {
    const rows = await db("provisional_members?status=eq.pending_palms&select=display_name");
    return rows.map((row: any) => row.display_name);
  },
  saveUpload: async ({ bytes, sha256: contentHash, period, month, asOf, filename, context }: any) => {
    const storagePath = rawReportObjectPath({ month, type: "monthEnd", index: 0, createdAt: Date.now(), sha256: contentHash });
    await uploadRawFile(bytes, storagePath);
    return insertReportImport({
      report_type: "other",
      period_start: period.start,
      period_end: period.end,
      storage_path: storagePath,
      sha256: contentHash,
      imported_by: context.personId,
      metadata: { category: "monthEnd", originalFilename: filename, uploadedBy: context.identity, reportMonth: month, asOf },
    });
  },
});

const partnerReportsApi = createPartnerReportsApi({
  getImports: reportImports,
  downloadReport,
  getRoster: async () => {
    const published = await currentPublished();
    if (!Array.isArray(published?.snapshot?.members)) throw Object.assign(new Error("尚無已生效的名錄快照"), { status: 503 });
    return published.snapshot.members.map((member: any) => member.name);
  },
});

const memberInteractionsApi = createMemberInteractionsApi({
  getImports: reportImports,
  downloadReport: async (row: any) => {
    const response = await serviceFetch(`/storage/v1/object/authenticated/${row.storage_bucket}/${row.storage_path}`);
    return new Uint8Array(await response.arrayBuffer());
  },
  getRoster: async () => {
    const published = await currentPublished();
    if (!Array.isArray(published?.snapshot?.members)) throw Object.assign(new Error("尚無已生效的名錄快照"), { status: 503 });
    return published.snapshot.members.map((member: any) => member.name);
  },
});

function reportCategory(row: any) {
  const metadata = row?.metadata || {};
  if (metadata.category) return metadata.category;
  const original = String(metadata.originalPath || metadata.originalFilename || row.storage_path || "");
  if (row.report_type === "monthly_palms") return "monthly";
  if (row.report_type === "membership") return "membership";
  if (row.report_type === "tenure") return "tenure";
  if (row.report_type === "audit") return "audit";
  if (/annual/i.test(original)) return "annual";
  if (row.report_type === "half_year_palms") return "halfYear";
  return "other";
}

function latestByCategory(rows: any[], category: string, period?: { start: string; end: string }) {
  return rows.find((row) => reportCategory(row) === category
    && (!period || (row.period_start === period.start && row.period_end === period.end)));
}

function validFullMonthPeriod(start: string, end: string) {
  if (!/^\d{4}-\d{2}-01$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return false;
  const startDate = new Date(`${start}T00:00:00Z`);
  const endDate = new Date(`${end}T00:00:00Z`);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || startDate > endDate) return false;
  const expectedEnd = new Date(Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth() + 1, 0));
  const months = (endDate.getUTCFullYear() - startDate.getUTCFullYear()) * 12 + endDate.getUTCMonth() - startDate.getUTCMonth() + 1;
  return end === isoDay(expectedEnd) && months >= 1 && months <= 24;
}

function reportForExactPeriod(rows: any[], period: { start: string; end: string }) {
  return rows.find((row: any) => row.period_start === period.start && row.period_end === period.end
    && ["renewal", "annual", "halfYear", "monthly"].includes(reportCategory(row)));
}

function auditDate(row: any) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(row?.period_start || ""))) return row.period_start;
  const source = [
    row?.storage_path,
    row?.metadata?.originalPath,
    row?.metadata?.originalFilename,
  ].filter(Boolean).join(" ");
  return source.match(/audit_week_(\d{4}-\d{2}-\d{2})\.xls/i)?.[1] || null;
}

async function downloadReport(row: any) {
  if (!row) throw new Error("缺少必要的 BNI 報表");
  const response = await serviceFetch(`/storage/v1/object/authenticated/${row.storage_bucket}/${row.storage_path}`);
  return response.text();
}

function attendanceCountList(map: Map<string, number>) {
  return [...map].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-Hant"))
    .map(([name, count]) => `${name}（${count}次）`).join("、");
}

async function saveMonthlyAttendance(report: any, importId: string, storagePath: string) {
  const activeRows = await db("members?status=eq.active&select=people!inner(display_name)");
  const active = new Set((activeRows || []).map((row: any) => String(row.people?.display_name || "").replace(/\s+/g, "")));
  const members = report.members.filter((member: any) => active.has(member.name));
  const absence = new Map<string, number>();
  const late = new Map<string, number>();
  const proxy = new Map<string, number>();
  let absenceActual = 0;
  let lateActual = 0;
  let proxyActual = 0;
  const add = (map: Map<string, number>, name: string, count: number) => map.set(name, (map.get(name) || 0) + count);
  for (const member of members) {
    if (member.absent) { absenceActual += member.absent; add(absence, member.name, member.absent); }
    if (member.late) { lateActual += member.late; add(late, member.name, member.late); }
    if (member.substitute) { proxyActual += member.substitute; add(proxy, member.name, member.substitute); }
  }
  const month = report.period.start.slice(0, 7);
  const summary = {
    month,
    memberCount: members.length,
    absenceActual,
    absenceList: attendanceCountList(absence),
    lateActual,
    lateList: attendanceCountList(late),
    proxyActual,
    proxyList: attendanceCountList(proxy),
    periodStart: report.period.start,
    periodEnd: report.period.end,
    source: `BNI Connect 單月 PALMS｜Private Storage/${storagePath}`,
    fetchedAt: new Date().toISOString(),
  };
  await db("monthly_attendance_summaries?on_conflict=month", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ month: `${month}-01`, summary, report_import_id: importId, generated_at: summary.fetchedAt }),
  });
  return summary;
}

async function latestAttendancePalms() {
  const imports = await reportImports();
  const source = latestByCategory(imports, "halfYear");
  if (!source) throw new Error("尚未上傳可作為出席基準的最新半年 PALMS");
  const parsed = parsePalmsText(await downloadReport(source), source.storage_path);
  return {
    importId: source.id,
    periodStart: parsed.period.start,
    periodEnd: parsed.period.end,
    importedAt: source.imported_at,
    source: `BNI Connect 半年 PALMS｜Private Storage/${source.storage_path}`,
    members: new Map(parsed.members.map((member: any) => [member.name, {
      late: Number(member.late) || 0,
      proxy: Number(member.substitute) || 0,
      absence: Number(member.absent) || 0,
    }])),
  };
}

function apiAttendanceRow(record: any, officialById: Map<string, any>, provisionalById: Map<string, any>) {
  const member = record.member_id
    ? officialById.get(record.member_id)
    : provisionalById.get(record.provisional_member_id);
  return {
    attendanceId: member?.attendanceId || "",
    name: member?.name || "",
    profession: member?.profession || "",
    provisional: Boolean(member?.provisional),
    at630: Boolean(record.present_0630),
    at700: Boolean(record.present_0700),
    late: Boolean(record.late),
    early: Boolean(record.left_early),
    proxy: Boolean(record.proxy),
    absent: Boolean(record.absent),
    speech: Boolean(record.presentation_completed),
    badge: Boolean(record.name_badge),
    pin: Boolean(record.pin_badge),
    suit: Boolean(record.suit),
    camera: Boolean(record.camera_on),
    note: record.notes || "",
  };
}

function operationalCounts(record: any) {
  return attendanceDomain.operationalCounts(record);
}

async function sha256Text(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function randomPublicToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function publicVoteUrl(token: string) {
  const configured = String(Deno.env.get("PUBLIC_VOTE_BASE_URL") || "").trim();
  const base = configured || "https://seanchen0427.github.io/BNI-VP/public-vote.html";
  if (!/^https:\/\/[A-Za-z0-9.-]+(?:\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*)?\/public-vote\.html$/.test(base)) {
    throw Object.assign(new Error("公開投票頁網址設定不正確"), { status: 503 });
  }
  return `${base}?t=${encodeURIComponent(token)}`;
}

function publicFeedbackUrl(token: string) {
  const configured = String(Deno.env.get("PUBLIC_FEEDBACK_BASE_URL") || "").trim();
  const base = configured || "https://seanchen0427.github.io/BNI-VP/public-feedback.html";
  if (!/^https:\/\/[A-Za-z0-9.-]+(?:\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*)?\/public-feedback\.html$/.test(base)) {
    throw Object.assign(new Error("公開回饋頁網址設定不正確"), { status: 503 });
  }
  return `${base}?f=${encodeURIComponent(token)}`;
}

function lineTargetChannel(row: any, routeKey = row?.route_key) {
  const channel = normalizeLineChannel(row?.oa_channel);
  if (!channel) throw Object.assign(new Error("LINE 群組缺少所屬 Bot 設定，請重新綁定群組"), { status: 409 });
  const required = routeKey ? lineChannelForRoute(routeKey) : channel;
  if (required && required !== channel) {
    throw Object.assign(new Error(`「${routeKey}」路由必須由${lineChannelLabel(required)}負責，請重新綁定群組`), { status: 409 });
  }
  return channel;
}

async function lineRequest(oaChannel: string, path: string, options: RequestInit = {}) {
  const token = lineAccessToken(oaChannel);
  if (!token) throw Object.assign(new Error(`${lineChannelLabel(oaChannel)} Channel Access Token 尚未設定`), { status: 503 });
  const response = await fetch(`https://api.line.me${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      ...(options.headers || {}),
    },
  });
  return response;
}

function publicLineTarget(row: any) {
  const oaChannel = normalizeLineChannel(row.oa_channel) || LINE_OA_CHANNELS.VICE_CHAIR;
  return {
    id: row.id,
    displayName: row.display_name || "待確認 LINE 群組",
    environment: row.purpose || null,
    routeKey: row.route_key || null,
    status: row.status,
    availableForAssignment: row.status === "discovered" || (row.status === "disabled" && !row.left_at),
    lastEventAt: row.last_event_at,
    verifiedAt: row.verified_at || null,
    oaChannel,
    oaName: lineChannelLabel(oaChannel),
    channelConfigured: Boolean(lineAccessToken(oaChannel)),
    deliveryStrategy: row.delivery_strategy || "push",
    opportunisticWindowMinutes: Number(row.opportunistic_window_minutes || 720),
  };
}

async function refreshLineGroupName(row: any) {
  const oaChannel = normalizeLineChannel(row.oa_channel) || LINE_OA_CHANNELS.VICE_CHAIR;
  if (!lineAccessToken(oaChannel) || (row.display_name && row.display_name !== "待確認 LINE 群組")) return row;
  try {
    const response = await lineRequest(oaChannel, `/v2/bot/group/${encodeURIComponent(row.line_group_id)}/summary`);
    if (!response.ok) return row;
    const summary = await response.json().catch(() => ({}));
    const displayName = String(summary.groupName || "").trim().slice(0, 200);
    if (!displayName) return row;
    await db(`line_group_targets?id=eq.${row.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ display_name: displayName }),
    });
    return { ...row, display_name: displayName };
  } catch {
    return row;
  }
}

async function lineAttendanceState(currentSession: any, context: Context) {
  if (!["admin", "vp"].includes(context.role)) return { visible: false };
  const targetRows = await db("line_group_targets?status=in.(discovered,active)&select=*&order=last_event_at.desc");
  const targets = await Promise.all((targetRows || []).map(refreshLineGroupName));
  const activeTarget = targets.find((target: any) => target.status === "active" && target.route_key === "attendance" && target.purpose === "production") || null;
  let delivery = null;
  if (currentSession?.id && currentSession?.announcement_snapshot && activeTarget) {
    const announcementHash = await sha256Text(lineAttendanceFingerprintSource(currentSession.announcement_snapshot));
    const deliveryRows = await db(
      `attendance_line_deliveries?attendance_session_id=eq.${currentSession.id}&group_target_id=eq.${activeTarget.id}&announcement_sha256=eq.${announcementHash}&select=status,attempt_count,requested_at,sent_at,failed_at,error_message&limit=1`,
    );
    const row = deliveryRows?.[0];
    if (row) delivery = {
      status: row.status,
      attemptCount: row.attempt_count,
      requestedAt: row.requested_at,
      sentAt: row.sent_at,
      failedAt: row.failed_at,
      errorMessage: row.error_message || "",
    };
  }
  return {
    visible: true,
    configured: Boolean(lineAccessToken(LINE_OA_CHANNELS.VICE_CHAIR)),
    target: activeTarget ? publicLineTarget(activeTarget) : null,
    discoveredTargets: targets.filter((target: any) => target.status === "discovered").map(publicLineTarget),
    delivery,
    ready: Boolean(lineAccessToken(LINE_OA_CHANNELS.VICE_CHAIR) && activeTarget && currentSession?.status === "confirmed" && currentSession?.announcement_snapshot && delivery?.status !== "sent"),
  };
}

const LINE_ROUTE_KEYS = new Set(["attendance", "committee", "leadership", "exchange"]);
const LINE_ENVIRONMENTS = new Set(["test", "production"]);

async function cancelPendingAnnouncementsForTarget(targetId: string, reason: string) {
  await db(
    `pending_announcements?group_target_id=eq.${encodeURIComponent(targetId)}&status=in.(pending,fallback_failed)`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({
        status: "cancelled",
        error_code: "TARGET_CHANGED",
        error_message: String(reason || "LINE 群組設定已變更").slice(0, 1000),
      }),
    },
  );
}

async function assignLineTarget(targetId: string, routeKey: string, environment: string, context: Context) {
  leadership(context);
  if (!/^[0-9a-f-]{36}$/i.test(targetId)) throw new Error("LINE 群組識別資料不正確");
  if (!LINE_ROUTE_KEYS.has(routeKey)) throw new Error("LINE 群組用途不正確");
  if (!LINE_ENVIRONMENTS.has(environment)) throw new Error("LINE 群組環境不正確");
  const rows = await db(`line_group_targets?id=eq.${encodeURIComponent(targetId)}&status=in.(discovered,active,disabled)&select=*&limit=1`);
  let target = rows?.[0];
  if (!target) throw Object.assign(new Error("這個 LINE 群組已更新，請重新整理後再操作"), { status: 409 });
  const requiredChannel = lineChannelForRoute(routeKey);
  const targetChannel = normalizeLineChannel(target.oa_channel);
  if (!requiredChannel || targetChannel !== requiredChannel) {
    throw Object.assign(new Error(`「${routeKey}」用途只能指定由${lineChannelLabel(requiredChannel)}發現的群組`), { status: 409 });
  }
  const summaryResponse = await lineRequest(targetChannel, `/v2/bot/group/${encodeURIComponent(target.line_group_id)}/summary`);
  const summary = await summaryResponse.json().catch(() => ({}));
  if (!summaryResponse.ok) {
    throw Object.assign(new Error("LINE Bot 目前無法確認此群組，請確認 Bot 仍在測試群中"), { status: 502 });
  }
  const now = new Date().toISOString();
  const replacedTargets = await db(`line_group_targets?status=eq.active&route_key=eq.${routeKey}&purpose=eq.${environment}&id=neq.${target.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify({ status: "disabled", purpose: null, route_key: null, verified_by: null, verified_at: null }),
  });
  for (const replaced of replacedTargets || []) {
    await cancelPendingAnnouncementsForTarget(replaced.id, "LINE 群組已被新的路由目標取代");
  }
  if (target.status === "active" && (target.route_key !== routeKey || target.purpose !== environment)) {
    await cancelPendingAnnouncementsForTarget(target.id, "LINE 群組用途已變更");
  }
  const activated = await db(`line_group_targets?id=eq.${target.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify({
      display_name: String(summary.groupName || target.display_name || "LINE 測試群").trim().slice(0, 200),
      purpose: environment,
      route_key: routeKey,
      delivery_strategy: routeKey === "exchange" ? "opportunistic" : "push",
      opportunistic_window_minutes: 720,
      status: "active",
      verified_by: context.personId,
      verified_at: now,
      left_at: null,
    }),
  });
  if (!activated?.[0]) throw Object.assign(new Error("群組連結狀態已變更，請重新整理"), { status: 409 });
  return { message: `已確認「${activated[0].display_name}」的 LINE 群組用途`, target: publicLineTarget(activated[0]) };
}

async function disableLineTarget(targetId: string, context: Context) {
  leadership(context);
  if (!/^[0-9a-f-]{36}$/i.test(targetId)) throw new Error("LINE 群組識別資料不正確");
  const updated = await db(`line_group_targets?id=eq.${encodeURIComponent(targetId)}&status=eq.active`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify({ status: "disabled", purpose: null, route_key: null, verified_by: null, verified_at: null }),
  });
  if (!updated?.[0]) throw Object.assign(new Error("群組設定已更新，請重新整理"), { status: 409 });
  await cancelPendingAnnouncementsForTarget(targetId, "LINE 群組已停用");
  return { message: `已停用「${updated[0].display_name}」`, target: publicLineTarget(updated[0]) };
}

async function lineGroupsApi(request: Request, context: Context) {
  leadership(context);
  if (request.method === "GET") {
    const rows = await db("line_group_targets?select=*&order=last_event_at.desc&limit=30");
    const targets = await Promise.all((rows || []).map(refreshLineGroupName));
    const channels = {
      viceChair: Boolean(lineAccessToken(LINE_OA_CHANNELS.VICE_CHAIR)),
      committee: Boolean(lineAccessToken(LINE_OA_CHANNELS.COMMITTEE)),
    };
    return { configured: channels.viceChair || channels.committee, channels, targets: targets.map(publicLineTarget) };
  }
  if (request.method !== "POST") throw Object.assign(new Error("不支援的操作"), { status: 405 });
  const body = await requestBody(request);
  if (body.action === "assign") {
    return assignLineTarget(String(body.targetId || ""), String(body.routeKey || ""), String(body.environment || "production"), context);
  }
  if (body.action === "disable") return disableLineTarget(String(body.targetId || ""), context);
  throw new Error("LINE 群組操作不正確");
}

function publicLineReminderRule(row: any) {
  const next = nextRuleOccurrence(row);
  return {
    reminderKey: row.reminder_key,
    displayName: row.display_name,
    enabled: Boolean(row.enabled),
    sendWeekday: row.send_weekday,
    sendTime: String(row.send_time || "").slice(0, 5),
    meetingWeekday: row.meeting_weekday,
    daysBefore: row.days_before,
    messageTemplate: row.message_template,
    mentionAll: Boolean(row.mention_all),
    deliveryStrategy: isOpportunisticReminder(row.reminder_key) ? "opportunistic" : "push",
    opportunisticWindowMinutes: isOpportunisticReminder(row.reminder_key) ? 720 : null,
    nextScheduledLocal: next?.localDateTime || null,
    updatedAt: row.updated_at,
  };
}

function publicLineReminderDelivery(row: any) {
  return {
    id: row.id,
    reminderKey: row.reminder_key,
    triggerSource: row.trigger_source,
    localDueDate: row.local_due_date,
    status: row.status,
    deliveryMode: row.status === "sent" ? "push" : null,
    requestedAt: row.requested_at,
    scheduledFor: row.scheduled_for || null,
    sentAt: row.sent_at,
    failedAt: row.failed_at,
    errorMessage: row.error_message || "",
  };
}

function publicPendingAnnouncement(row: any) {
  const canHandleManually = row.trigger_source === "scheduled"
    && ["fallback_notified", "failed", "expired"].includes(row.status);
  return {
    id: row.id,
    reminderKey: row.reminder_key,
    triggerSource: row.trigger_source,
    localDueDate: row.local_due_date,
    status: row.status,
    deliveryMode: row.delivery_mode || null,
    requestedAt: row.requested_at,
    scheduledFor: row.scheduled_for,
    windowStart: row.window_start,
    windowEnd: row.window_end,
    sentAt: row.delivered_at || row.manual_completed_at || null,
    fallbackNotifiedAt: row.fallback_notified_at || null,
    failedAt: row.failed_at,
    errorMessage: row.error_message || "",
    messageText: canHandleManually ? row.message_text : "",
    canMarkManual: canHandleManually,
  };
}

function publicCommitteeWorkDigestDelivery(row: any) {
  if (!row) return null;
  return {
    status: row.status,
    requestedAt: row.requested_at,
    sentAt: row.sent_at,
    failedAt: row.failed_at,
    errorMessage: row.error_message || "",
  };
}

async function buildCommitteeWorkDigestPreview() {
  const [taskRows, assignments, stateRows, people] = await Promise.all([
    db(`tasks?source=eq.${TASK_SOURCE}&status=in.(pending,in_progress)&select=id,source_reference,category,title,due_at,lead_person_id,revision,result_summary&order=due_at.asc.nullslast`),
    db("task_assignments?select=task_id,person_id,role&order=assigned_at.asc"),
    db("task_case_states?select=task_id,workflow,revision"),
    db("people?select=id,display_name"),
  ]);
  const names = new Map((people || []).map((person: any) => [person.id, person.display_name]));
  const assignmentsByTask = new Map<string, any[]>();
  for (const assignment of assignments || []) {
    if (!assignmentsByTask.has(assignment.task_id)) assignmentsByTask.set(assignment.task_id, []);
    assignmentsByTask.get(assignment.task_id)!.push(assignment);
  }
  const stateByTask = new Map((stateRows || []).map((row: any) => [row.task_id, row]));
  const tasks = (taskRows || []).map((row: any) => {
    const meta: any = parseTaskJson(row.result_summary);
    const assigned = assignmentsByTask.get(row.id) || [];
    const state = stateByTask.get(row.id) || {};
    return {
      id: row.source_reference,
      type: row.category,
      member: row.title,
      dueAt: meta.scheduledAt || row.due_at || "",
      lead: names.get(row.lead_person_id) || "",
      companions: assigned.filter((item: any) => item.role === "companion")
        .map((item: any) => names.get(item.person_id)).filter(Boolean),
      revision: Number(row.revision || 0),
      workflowRevision: Number(state.revision || 0),
      workflow: state.workflow || {},
    };
  });
  const digest = buildCommitteeWorkDigest(tasks);
  return {
    content: digest.content,
    counts: digest.counts,
    sourceFingerprint: await sha256Text(digest.source),
    generatedAt: new Date().toISOString(),
  };
}

async function committeeWorkDigestState(target: any) {
  const preview = await buildCommitteeWorkDigestPreview();
  const deliveries = await db("committee_work_digest_deliveries?select=status,requested_at,sent_at,failed_at,error_message&order=requested_at.desc&limit=1");
  return {
    ...preview,
    target: target ? publicLineTarget(target) : null,
    ready: Boolean(target && lineAccessToken(lineTargetChannel(target, "committee"))),
    delivery: publicCommitteeWorkDigestDelivery(deliveries?.[0]),
  };
}

async function lineRemindersState() {
  const [rules, targets, deliveries, pendingAnnouncements] = await Promise.all([
    db("line_reminder_rules?select=*&order=reminder_key.asc"),
    db("line_group_targets?status=eq.active&purpose=eq.production&route_key=in.(exchange,committee)&select=*&order=route_key.asc"),
    db("line_reminder_deliveries?select=id,reminder_key,trigger_source,local_due_date,scheduled_for,status,requested_at,sent_at,failed_at,error_message&order=requested_at.desc&limit=20"),
    db("pending_announcements?select=id,reminder_key,trigger_source,local_due_date,scheduled_for,window_start,window_end,status,delivery_mode,requested_at,delivered_at,fallback_notified_at,manual_completed_at,failed_at,error_message,message_text&order=requested_at.desc&limit=30"),
  ]);
  const targetByRoute = Object.fromEntries((targets || []).map((target: any) => [target.route_key, publicLineTarget(target)]));
  const workDigest = await committeeWorkDigestState((targets || []).find((target: any) => target.route_key === "committee") || null);
  return {
    configured: Boolean(lineAccessToken(LINE_OA_CHANNELS.VICE_CHAIR) || lineAccessToken(LINE_OA_CHANNELS.COMMITTEE)),
    channels: {
      viceChair: Boolean(lineAccessToken(LINE_OA_CHANNELS.VICE_CHAIR)),
      committee: Boolean(lineAccessToken(LINE_OA_CHANNELS.COMMITTEE)),
    },
    schedulerReady: Boolean(Deno.env.get("LINE_REMINDER_CRON_SECRET")),
    target: targetByRoute.exchange || null,
    targets: {
      exchange: targetByRoute.exchange || null,
      committee: targetByRoute.committee || null,
    },
    rules: (rules || []).map(publicLineReminderRule),
    deliveries: [
      ...(deliveries || []).map(publicLineReminderDelivery),
      ...(pendingAnnouncements || []).map(publicPendingAnnouncement),
    ].sort((left, right) => String(right.requestedAt || "").localeCompare(String(left.requestedAt || ""))).slice(0, 30),
    workDigest,
  };
}

async function finishLineReminderDelivery(deliveryId: string, patch: any) {
  await db(`line_reminder_deliveries?id=eq.${deliveryId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(patch),
  });
}

async function finishCommitteeWorkDigestDelivery(deliveryId: string, patch: any) {
  await db(`committee_work_digest_deliveries?id=eq.${deliveryId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(patch),
  });
}

async function beginCommitteeWorkDigestDelivery(target: any, sourceHash: string, messageHash: string, context: Context) {
  const localDate = taipeiDay();
  const existingRows = await db(
    `committee_work_digest_deliveries?group_target_id=eq.${target.id}`
      + `&local_due_date=eq.${localDate}&message_sha256=eq.${messageHash}&select=*&limit=1`,
  );
  const existing = existingRows?.[0];
  if (existing?.status === "sent") {
    throw Object.assign(new Error("今天相同內容的工作進度已送達，系統已阻擋重複發送"), { status: 409 });
  }
  if (existing?.status === "processing" && Date.now() - new Date(existing.requested_at).getTime() < 5 * 60 * 1000) {
    throw Object.assign(new Error("工作進度正在發送，請勿重複操作"), { status: 409 });
  }
  const now = new Date().toISOString();
  if (existing) {
    const updated = await db(`committee_work_digest_deliveries?id=eq.${existing.id}&status=neq.sent`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({
        source_sha256: sourceHash,
        status: "processing",
        attempt_count: Number(existing.attempt_count || 0) + 1,
        requested_by: context.personId,
        requested_by_auth_user_id: context.userId,
        requested_at: now,
        sent_at: null,
        failed_at: null,
        line_request_id: null,
        line_message_id: null,
        error_code: null,
        error_message: null,
      }),
    });
    if (!updated?.[0]) throw Object.assign(new Error("工作進度發送狀態已更新，請重新整理"), { status: 409 });
    return updated[0];
  }
  try {
    const inserted = await db("committee_work_digest_deliveries", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({
        group_target_id: target.id,
        local_due_date: localDate,
        source_sha256: sourceHash,
        message_sha256: messageHash,
        requested_by: context.personId,
        requested_by_auth_user_id: context.userId,
        requested_at: now,
      }),
    });
    return inserted[0];
  } catch (error) {
    if (String((error as Error)?.message || error).includes("duplicate key")) {
      throw Object.assign(new Error("工作進度正在發送或已送達，請勿重複操作"), { status: 409 });
    }
    throw error;
  }
}

async function sendCommitteeWorkDigest(contentInput: unknown, sourceFingerprintInput: unknown, context: Context) {
  const content = String(contentInput || "").trim();
  if (!content || [...content].length > 4500) throw new Error("工作進度文案必須為 1 至 4,500 字");
  const sourceFingerprint = String(sourceFingerprintInput || "");
  if (!/^[0-9a-f]{64}$/.test(sourceFingerprint)) throw new Error("工作進度預覽版本不正確，請重新產生");
  const targets = await db("line_group_targets?status=eq.active&route_key=eq.committee&oa_channel=eq.committee&purpose=eq.production&select=*&limit=1");
  const target = targets?.[0];
  if (!target) throw Object.assign(new Error("尚未將會員委員秘書Bot綁定至會員委員會群"), { status: 409 });
  const oaChannel = lineTargetChannel(target, "committee");
  if (!lineAccessToken(oaChannel)) throw Object.assign(new Error("會員委員秘書Bot Channel Access Token 尚未設定"), { status: 503 });
  const latest = await buildCommitteeWorkDigestPreview();
  if (latest.sourceFingerprint !== sourceFingerprint) {
    throw Object.assign(new Error("案件或分工已在其他裝置更新，請重新產生預覽後再發送"), { status: 409 });
  }
  const messageHash = await sha256Text(`committee-work-digest-text-v2-v1\n${content}`);
  const delivery = await beginCommitteeWorkDigestDelivery(target, sourceFingerprint, messageHash, context);
  const message = buildLineMentionAllMessage(content);
  let response: Response;
  try {
    response = await lineRequest(oaChannel, "/v2/bot/message/push", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Line-Retry-Key": delivery.retry_key },
      body: JSON.stringify({ to: target.line_group_id, messages: [message] }),
    });
  } catch (error) {
    const errorMessage = String((error as Error)?.message || error).slice(0, 1000);
    await finishCommitteeWorkDigestDelivery(delivery.id, { status: "failed", failed_at: new Date().toISOString(), error_code: "NETWORK", error_message: errorMessage });
    throw Object.assign(new Error(`LINE 平台連線失敗：${errorMessage}`), { status: 502 });
  }
  const payload = await response.json().catch(() => ({}));
  const acceptedRequestId = response.headers.get("x-line-accepted-request-id") || "";
  if (!response.ok && !(response.status === 409 && acceptedRequestId)) {
    const errorMessage = String(payload.message || `LINE HTTP ${response.status}`).slice(0, 1000);
    await finishCommitteeWorkDigestDelivery(delivery.id, { status: "failed", failed_at: new Date().toISOString(), error_code: `HTTP_${response.status}`, error_message: errorMessage });
    throw Object.assign(new Error(`LINE 工作進度發送失敗：${errorMessage}`), { status: 502 });
  }
  await finishCommitteeWorkDigestDelivery(delivery.id, {
    status: "sent",
    sent_at: new Date().toISOString(),
    line_request_id: response.headers.get("x-line-request-id") || acceptedRequestId || null,
    line_message_id: payload?.sentMessages?.[0]?.id || null,
  });
  return { message: `工作進度已由會員委員秘書Bot發送到「${target.display_name}」`, state: await lineRemindersState() };
}

async function findCaseFeedbackLineDelivery(taskId: string) {
  const rows = await db(
    `case_feedback_line_deliveries?task_id=eq.${taskId}&notification_type=eq.feedback_open&select=*&limit=1`,
  );
  return rows?.[0] || null;
}

async function beginCaseFeedbackLineDelivery(task: any, target: any, messageHash: string, context: Context) {
  const existing = await findCaseFeedbackLineDelivery(task.id);
  if (existing?.status === "sent") return { delivery: existing, alreadySent: true };
  if (existing?.status === "processing" && Date.now() - new Date(existing.requested_at).getTime() < 5 * 60 * 1000) {
    throw Object.assign(new Error("LINE 委員回饋通知正在發送，請勿重複操作"), { status: 409 });
  }
  const now = new Date().toISOString();
  if (existing) {
    const updated = await db(`case_feedback_line_deliveries?id=eq.${existing.id}&status=neq.sent`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({
        group_target_id: target.id,
        message_sha256: messageHash,
        status: "processing",
        attempt_count: Number(existing.attempt_count || 0) + 1,
        requested_by: context.personId,
        requested_by_auth_user_id: context.userId,
        requested_at: now,
        sent_at: null,
        failed_at: null,
        line_request_id: null,
        line_message_id: null,
        error_code: null,
        error_message: null,
      }),
    });
    if (!updated?.[0]) throw Object.assign(new Error("LINE 委員回饋通知狀態已更新，請重新整理"), { status: 409 });
    return { delivery: updated[0], alreadySent: false };
  }
  try {
    const inserted = await db("case_feedback_line_deliveries", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({
        task_id: task.id,
        group_target_id: target.id,
        notification_type: "feedback_open",
        message_sha256: messageHash,
        requested_by: context.personId,
        requested_by_auth_user_id: context.userId,
      }),
    });
    return { delivery: inserted[0], alreadySent: false };
  } catch (error) {
    if (String((error as Error)?.message || error).includes("duplicate key")) {
      throw Object.assign(new Error("LINE 委員回饋通知正在發送或已送達，請勿重複操作"), { status: 409 });
    }
    throw error;
  }
}

async function finishCaseFeedbackLineDelivery(deliveryId: string, patch: any) {
  await db(`case_feedback_line_deliveries?id=eq.${deliveryId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(patch),
  });
}

async function findCaseVoteLineDelivery(task: any, snapshot: any, target: any, messageHash: string) {
  const rows = await db(
    `case_vote_line_deliveries?task_id=eq.${task.id}`
      + `&snapshot_id=eq.${snapshot.id}`
      + `&group_target_id=eq.${target.id}`
      + `&notification_type=eq.vote_open`
      + `&deadline_at=eq.${encodeURIComponent(snapshot.deadline_at)}`
      + `&message_sha256=eq.${messageHash}`
      + "&select=*&limit=1",
  );
  return rows?.[0] || null;
}

async function beginCaseVoteLineDelivery(task: any, snapshot: any, target: any, messageHash: string, context: Context) {
  const existing = await findCaseVoteLineDelivery(task, snapshot, target, messageHash);
  if (existing?.status === "sent") return { delivery: existing, alreadySent: true };
  if (existing?.status === "processing" && Date.now() - new Date(existing.requested_at).getTime() < 5 * 60 * 1000) {
    throw Object.assign(new Error("LINE 投票通知正在發送，請勿重複操作"), { status: 409 });
  }
  const now = new Date().toISOString();
  if (existing) {
    const updated = await db(`case_vote_line_deliveries?id=eq.${existing.id}&status=neq.sent`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({
        status: "processing",
        attempt_count: Number(existing.attempt_count || 0) + 1,
        requested_by: context.personId,
        requested_by_auth_user_id: context.userId,
        requested_at: now,
        sent_at: null,
        failed_at: null,
        line_request_id: null,
        line_message_id: null,
        error_code: null,
        error_message: null,
      }),
    });
    if (!updated?.[0]) throw Object.assign(new Error("LINE 投票通知狀態已更新，請重新整理"), { status: 409 });
    return { delivery: updated[0], alreadySent: false };
  }
  try {
    const inserted = await db("case_vote_line_deliveries", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({
        task_id: task.id,
        snapshot_id: snapshot.id,
        group_target_id: target.id,
        notification_type: "vote_open",
        deadline_at: snapshot.deadline_at,
        message_sha256: messageHash,
        requested_by: context.personId,
        requested_by_auth_user_id: context.userId,
      }),
    });
    return { delivery: inserted[0], alreadySent: false };
  } catch (error) {
    if (String((error as Error)?.message || error).includes("duplicate key")) {
      throw Object.assign(new Error("LINE 投票通知正在發送或已送達，請勿重複操作"), { status: 409 });
    }
    throw error;
  }
}

async function finishCaseVoteLineDelivery(deliveryId: string, patch: any) {
  await db(`case_vote_line_deliveries?id=eq.${deliveryId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(patch),
  });
}

async function findCaseResultLineDelivery(taskId: string) {
  const rows = await db(
    `case_result_line_deliveries?task_id=eq.${taskId}&notification_type=eq.final_result&select=*&limit=1`,
  );
  return rows?.[0] || null;
}

async function beginCaseResultLineDelivery(
  task: any,
  snapshot: any,
  target: any,
  announcementHash: string,
  payloadSnapshot: any,
  context: Context,
) {
  const existing = await findCaseResultLineDelivery(task.id);
  if (existing?.status === "sent") return { delivery: existing, alreadySent: true };
  if (existing?.status === "processing" && Date.now() - new Date(existing.requested_at).getTime() < 5 * 60 * 1000) {
    throw Object.assign(new Error("LINE 正式結果公告正在發送，請勿重複操作"), { status: 409 });
  }
  const now = new Date().toISOString();
  if (existing) {
    const updated = await db(`case_result_line_deliveries?id=eq.${existing.id}&status=neq.sent`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({
        snapshot_id: snapshot.id,
        group_target_id: target.id,
        decision_result: "approved",
        announcement_sha256: announcementHash,
        payload_snapshot: payloadSnapshot,
        status: "processing",
        attempt_count: Number(existing.attempt_count || 0) + 1,
        requested_by: context.personId,
        requested_by_auth_user_id: context.userId,
        requested_at: now,
        sent_at: null,
        failed_at: null,
        line_request_id: null,
        line_message_id: null,
        error_code: null,
        error_message: null,
      }),
    });
    if (!updated?.[0]) throw Object.assign(new Error("LINE 正式結果公告狀態已更新，請重新整理"), { status: 409 });
    return { delivery: updated[0], alreadySent: false };
  }
  try {
    const inserted = await db("case_result_line_deliveries", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({
        task_id: task.id,
        snapshot_id: snapshot.id,
        group_target_id: target.id,
        notification_type: "final_result",
        decision_result: "approved",
        announcement_sha256: announcementHash,
        payload_snapshot: payloadSnapshot,
        requested_by: context.personId,
        requested_by_auth_user_id: context.userId,
      }),
    });
    return { delivery: inserted[0], alreadySent: false };
  } catch (error) {
    if (String((error as Error)?.message || error).includes("duplicate key")) {
      throw Object.assign(new Error("LINE 正式結果公告正在發送或已送達，請勿重複操作"), { status: 409 });
    }
    throw error;
  }
}

async function finishCaseResultLineDelivery(deliveryId: string, patch: any) {
  await db(`case_result_line_deliveries?id=eq.${deliveryId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(patch),
  });
}

async function queueReplyDrivenReminderTest(rule: any, target: any, context: Context) {
  if (target.delivery_strategy !== "opportunistic" || target.oa_channel !== LINE_OA_CHANNELS.VICE_CHAIR) {
    throw Object.assign(new Error("交流群尚未啟用回覆驅動投遞，請重新指定群組"), { status: 409 });
  }
  const liveTests = await db(
    `pending_announcements?reminder_key=eq.${encodeURIComponent(rule.reminder_key)}`
      + `&group_target_id=eq.${target.id}&trigger_source=eq.manual_test&status=in.(pending,replying)&select=id,window_end&limit=1`,
  );
  if (liveTests?.[0]) {
    throw Object.assign(new Error("這項提醒已在等待交流群新訊息，請勿重複建立測試"), { status: 409 });
  }
  const now = new Date();
  const windowEnd = new Date(now.getTime() + 15 * 60_000);
  const content = String(rule.message_template || "").trim();
  const message = rule.mention_all ? buildLineMentionAllMessage(content) : { type: "text", text: content };
  await db("pending_announcements", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({
      delivery_key: `manual-reply:${rule.reminder_key}:${crypto.randomUUID()}`,
      reminder_key: rule.reminder_key,
      group_target_id: target.id,
      oa_channel: LINE_OA_CHANNELS.VICE_CHAIR,
      trigger_source: "manual_test",
      local_due_date: taipeiDay(now),
      scheduled_for: windowEnd.toISOString(),
      window_start: now.toISOString(),
      window_end: windowEnd.toISOString(),
      group_display_name: String(target.display_name || "富聯交流群").trim().slice(0, 200),
      message_text: content,
      message_payload: message,
      message_sha256: await sha256Text(JSON.stringify(message)),
      requested_by: context.personId,
      requested_by_auth_user_id: context.userId,
      requested_at: now.toISOString(),
    }),
  });
  return {
    message: `已開啟 15 分鐘回覆測試；「${target.display_name}」的下一則新訊息將觸發免費 @所有人提醒`,
    state: await lineRemindersState(),
  };
}

async function sendLineReminderTest(reminderKey: string, context: Context) {
  if (!LINE_REMINDER_KEYS.includes(reminderKey)) throw new Error("提醒類型不正確");
  const routeKey = reminderRouteKey(reminderKey);
  const [rules, targets] = await Promise.all([
    db(`line_reminder_rules?reminder_key=eq.${encodeURIComponent(reminderKey)}&select=*&limit=1`),
    db(`line_group_targets?status=eq.active&route_key=eq.${encodeURIComponent(routeKey)}&purpose=eq.production&select=*&limit=1`),
  ]);
  const rule = rules?.[0];
  const target = targets?.[0];
  if (!rule) throw Object.assign(new Error("找不到指定提醒"), { status: 404 });
  if (!target) throw Object.assign(new Error(`尚未在後台指定${routeKey === "committee" ? "會員委員會群" : "交流群"}`), { status: 409 });
  const oaChannel = lineTargetChannel(target, routeKey);
  if (!lineAccessToken(oaChannel)) throw Object.assign(new Error(`${lineChannelLabel(oaChannel)} Channel Access Token 尚未設定`), { status: 503 });
  if (isOpportunisticReminder(reminderKey)) return queueReplyDrivenReminderTest(rule, target, context);
  const content = String(rule.message_template || "").trim();
  const message = rule.mention_all ? buildLineMentionAllMessage(content) : { type: "text", text: content };
  const id = crypto.randomUUID();
  const retryKey = crypto.randomUUID();
  const now = new Date().toISOString();
  const deliveryRows = await db("line_reminder_deliveries", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify({
      delivery_key: `manual:${reminderKey}:${id}`,
      reminder_key: reminderKey,
      group_target_id: target.id,
      trigger_source: "manual_test",
      local_due_date: taipeiDay(),
      message_sha256: await sha256Text(content),
      retry_key: retryKey,
      requested_by: context.personId,
      requested_by_auth_user_id: context.userId,
      requested_at: now,
    }),
  });
  const delivery = deliveryRows?.[0];
  let response: Response;
  try {
    response = await lineRequest(oaChannel, "/v2/bot/message/push", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Line-Retry-Key": retryKey },
      body: JSON.stringify({ to: target.line_group_id, messages: [message] }),
    });
  } catch (error) {
    const errorMessage = String((error as Error)?.message || error).slice(0, 1000);
    await finishLineReminderDelivery(delivery.id, { status: "failed", failed_at: new Date().toISOString(), error_code: "NETWORK", error_message: errorMessage });
    throw Object.assign(new Error(`LINE 平台連線失敗：${errorMessage}`), { status: 502 });
  }
  const payload = await response.json().catch(() => ({}));
  const acceptedRequestId = response.headers.get("x-line-accepted-request-id") || "";
  if (!response.ok && !(response.status === 409 && acceptedRequestId)) {
    const errorMessage = String(payload.message || `LINE HTTP ${response.status}`).slice(0, 1000);
    await finishLineReminderDelivery(delivery.id, { status: "failed", failed_at: new Date().toISOString(), error_code: `HTTP_${response.status}`, error_message: errorMessage });
    throw Object.assign(new Error(`LINE 測試發送失敗：${errorMessage}`), { status: 502 });
  }
  await finishLineReminderDelivery(delivery.id, {
    status: "sent",
    sent_at: new Date().toISOString(),
    line_request_id: response.headers.get("x-line-request-id") || acceptedRequestId || null,
    line_message_id: payload?.sentMessages?.[0]?.id || null,
  });
  return { message: `測試提醒已由${lineChannelLabel(oaChannel)}發送到「${target.display_name}」`, state: await lineRemindersState() };
}

async function markLineReminderManuallyDelivered(announcementId: string, context: Context) {
  if (!/^[0-9a-f-]{36}$/i.test(announcementId)) throw new Error("待發提醒識別資料不正確");
  const now = new Date().toISOString();
  const rows = await db(
    `pending_announcements?id=eq.${encodeURIComponent(announcementId)}`
      + "&trigger_source=eq.scheduled&status=in.(fallback_notified,failed,expired)",
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({
        status: "manual_delivered",
        delivery_mode: "manual",
        delivered_at: now,
        manual_completed_at: now,
        manual_completed_by: context.personId,
        failed_at: null,
        error_code: null,
        error_message: null,
      }),
    },
  );
  if (!rows?.[0]) throw Object.assign(new Error("這則提醒狀態已變更，請重新整理後再確認"), { status: 409 });
  return { message: "已記錄由人工貼至交流群", state: await lineRemindersState() };
}

async function lineRemindersApi(request: Request, context: Context) {
  leadership(context);
  if (request.method === "GET") return lineRemindersState();
  if (request.method !== "POST") throw Object.assign(new Error("不支援的操作"), { status: 405 });
  const body = await requestBody(request);
  if (body.action === "test") return sendLineReminderTest(String(body.reminderKey || ""), context);
  if (body.action === "mark_manual") return markLineReminderManuallyDelivered(String(body.announcementId || ""), context);
  if (body.action === "work_digest_send") return sendCommitteeWorkDigest(body.content, body.sourceFingerprint, context);
  if (body.action !== "save") throw new Error("常態通知操作不正確");
  if (!Array.isArray(body.rules) || body.rules.length !== LINE_REMINDER_KEYS.length) throw new Error("提醒設定不完整");
  const submittedKeys = new Set(body.rules.map((rule: any) => String(rule?.reminderKey || "")));
  if (submittedKeys.size !== LINE_REMINDER_KEYS.length || !LINE_REMINDER_KEYS.every(key => submittedKeys.has(key))) throw new Error("提醒設定類型不完整");
  const updates = body.rules.map(validateReminderUpdate);
  if (updates.some((rule: any) => rule.enabled)) {
    if (!Deno.env.get("LINE_REMINDER_CRON_SECRET")) throw Object.assign(new Error("Supabase 排程尚未啟用，請先保持提醒關閉"), { status: 409 });
    const requiredRoutes = new Set(updates.filter((rule: any) => rule.enabled).map((rule: any) => reminderRouteKey(rule.reminder_key)));
    const targets = await db("line_group_targets?status=eq.active&purpose=eq.production&route_key=in.(exchange,committee)&select=route_key,oa_channel,delivery_strategy");
    const activeRoutes = new Set((targets || [])
      .filter((target: any) => lineChannelForRoute(target.route_key) === normalizeLineChannel(target.oa_channel)
        && (target.route_key !== "exchange" || target.delivery_strategy === "opportunistic")
        && Boolean(lineAccessToken(target.oa_channel)))
      .map((target: any) => target.route_key));
    const missingRoute = [...requiredRoutes].find(route => !activeRoutes.has(route));
    if (missingRoute) throw Object.assign(new Error(`啟用提醒前，請先在系統設定指定${missingRoute === "committee" ? "會員委員會群" : "交流群"}`), { status: 409 });
  }
  for (const rule of updates) {
    await db(`line_reminder_rules?reminder_key=eq.${encodeURIComponent(rule.reminder_key)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ ...rule, updated_by: context.personId }),
    });
    if (!rule.enabled && isOpportunisticReminder(rule.reminder_key)) {
      await db(
        `pending_announcements?reminder_key=eq.${encodeURIComponent(rule.reminder_key)}&status=in.(pending,fallback_failed)`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
          body: JSON.stringify({
            status: "cancelled",
            error_code: "RULE_DISABLED",
            error_message: "提醒規則已停用",
          }),
        },
      );
    }
  }
  return { message: "常態通知設定已保存", state: await lineRemindersState() };
}

async function beginLineDelivery(session: any, target: any, announcementHash: string, context: Context) {
  const existingRows = await db(
    `attendance_line_deliveries?attendance_session_id=eq.${session.id}&group_target_id=eq.${target.id}&announcement_sha256=eq.${announcementHash}&select=*&limit=1`,
  );
  const existing = existingRows?.[0];
  if (existing?.status === "sent") {
    throw Object.assign(new Error("這個版本的公告已發送到 LINE 群組，系統已阻擋重複發送"), { status: 409 });
  }
  if (existing?.status === "processing" && Date.now() - new Date(existing.requested_at).getTime() < 5 * 60 * 1000) {
    throw Object.assign(new Error("LINE 公告正在發送，請勿重複操作"), { status: 409 });
  }
  const now = new Date().toISOString();
  if (existing) {
    const updated = await db(`attendance_line_deliveries?id=eq.${existing.id}&status=neq.sent`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({
        status: "processing",
        attempt_count: Number(existing.attempt_count || 0) + 1,
        requested_by: context.personId,
        requested_by_auth_user_id: context.userId,
        requested_at: now,
        sent_at: null,
        failed_at: null,
        line_request_id: null,
        line_message_id: null,
        error_code: null,
        error_message: null,
      }),
    });
    if (!updated?.[0]) throw Object.assign(new Error("LINE 公告狀態已更新，請重新整理"), { status: 409 });
    return updated[0];
  }
  try {
    const inserted = await db("attendance_line_deliveries", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({
        attendance_session_id: session.id,
        group_target_id: target.id,
        announcement_sha256: announcementHash,
        requested_by: context.personId,
        requested_by_auth_user_id: context.userId,
      }),
    });
    return inserted[0];
  } catch (error) {
    if (String((error as Error)?.message || error).includes("duplicate key")) {
      throw Object.assign(new Error("LINE 公告正在發送或已發送，請勿重複操作"), { status: 409 });
    }
    throw error;
  }
}

async function finishLineDelivery(deliveryId: string, patch: any) {
  await db(`attendance_line_deliveries?id=eq.${deliveryId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(patch),
  });
}

async function sendLineAttendance(meetingDate: string, context: Context) {
  leadership(context);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meetingDate)) throw new Error("例會日期格式不正確");
  const [sessionRows, targetRows] = await Promise.all([
    db(`attendance_sessions?meeting_date=eq.${meetingDate}&status=eq.confirmed&select=id,meeting_date,status,announcement_snapshot&limit=1`),
    db("line_group_targets?status=eq.active&route_key=eq.attendance&oa_channel=eq.vice_chair&purpose=eq.production&select=*&limit=1"),
  ]);
  const session = sessionRows?.[0];
  const target = targetRows?.[0];
  if (!session?.announcement_snapshot) throw Object.assign(new Error("本週尚未完成最終確認，不能發送到 LINE"), { status: 409 });
  if (!target) throw Object.assign(new Error("尚未在後台設定每週出席公告群"), { status: 409 });
  const oaChannel = lineTargetChannel(target, "attendance");
  if (!lineAccessToken(oaChannel)) throw Object.assign(new Error("副主席秘書Bot Channel Access Token 尚未設定"), { status: 503 });
  const announcement = String(session.announcement_snapshot);
  let lineMessage;
  try {
    lineMessage = buildLineAttendanceMessage(announcement);
  } catch (error) {
    throw Object.assign(error as Error, { status: 413 });
  }
  const announcementHash = await sha256Text(lineAttendanceFingerprintSource(announcement));
  const delivery = await beginLineDelivery(session, target, announcementHash, context);
  let response: Response;
  try {
    response = await lineRequest(oaChannel, "/v2/bot/message/push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Line-Retry-Key": delivery.retry_key,
      },
      body: JSON.stringify({ to: target.line_group_id, messages: [lineMessage] }),
    });
  } catch (error) {
    const message = String((error as Error)?.message || error).slice(0, 1000);
    await finishLineDelivery(delivery.id, { status: "failed", failed_at: new Date().toISOString(), error_code: "NETWORK", error_message: message });
    throw Object.assign(new Error(`LINE 平台連線失敗：${message}`), { status: 502 });
  }
  const payload = await response.json().catch(() => ({}));
  const acceptedRequestId = response.headers.get("x-line-accepted-request-id") || "";
  if (!response.ok && !(response.status === 409 && acceptedRequestId)) {
    const message = String(payload.message || `LINE HTTP ${response.status}`).slice(0, 1000);
    await finishLineDelivery(delivery.id, {
      status: "failed",
      failed_at: new Date().toISOString(),
      error_code: `HTTP_${response.status}`,
      error_message: message,
      line_request_id: response.headers.get("x-line-request-id") || null,
    });
    throw Object.assign(new Error(`LINE 發送失敗：${message}`), { status: 502 });
  }
  const sentAt = new Date().toISOString();
  const requestId = response.headers.get("x-line-request-id") || acceptedRequestId || null;
  await finishLineDelivery(delivery.id, {
    status: "sent",
    sent_at: sentAt,
    failed_at: null,
    error_code: null,
    error_message: null,
    line_request_id: requestId,
    line_message_id: payload?.sentMessages?.[0]?.id || null,
  });
  await db(`attendance_sessions?id=eq.${session.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ announcement_sent_at: sentAt }),
  });
  return { message: `公告已發送到「${target.display_name}」`, sentAt, target: publicLineTarget(target) };
}

async function attendanceState(meetingDate: string, context: Context) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meetingDate)) throw new Error("例會日期格式不正確");
  const [baseline, memberRows, provisionalRows, peopleRows, sessions, selectedSessions] = await Promise.all([
    latestAttendancePalms(),
    db("members?status=eq.active&select=id,profession,people!inner(id,display_name)&order=created_at.asc"),
    db("provisional_members?status=eq.pending_palms&select=id,display_name,profession,joined_on&order=registered_at.asc"),
    db("people?status=eq.active&select=id,display_name"),
    loadAttendanceHistory(db),
    db(`attendance_sessions?meeting_date=eq.${meetingDate}&select=*&limit=1`),
  ]);
  const officialMembers = memberRows.map((row: any) => ({
    id: row.id,
    attendanceId: `member:${row.id}`,
    personId: row.people.id,
    name: String(row.people.display_name || "").replace(/\s+/g, ""),
    profession: row.profession || "",
    provisional: false,
  }));
  const provisionalMembers = (provisionalRows || []).map((row: any) => ({
    id: row.id,
    attendanceId: `provisional:${row.id}`,
    personId: null,
    name: String(row.display_name || "").replace(/\s+/g, ""),
    profession: row.profession || "",
    joinedOn: row.joined_on,
    provisional: true,
  }));
  const members = [...officialMembers, ...provisionalMembers];
  const officialById = new Map(officialMembers.map((member: any) => [member.id, member]));
  const provisionalById = new Map(provisionalMembers.map((member: any) => [member.id, member]));
  const memberByAttendanceId = new Map(members.map((member: any) => [member.attendanceId, member]));
  const people = new Map(peopleRows.map((person: any) => [person.id, person.display_name]));
  const currentSession = selectedSessions[0] || null;
  const currentRecords = currentSession
    ? await db(`attendance_records?session_id=eq.${currentSession.id}&select=*&order=created_at.asc`)
    : [];
  const overlaySessions = (await db(
    `attendance_sessions?status=eq.confirmed&select=id,meeting_date,attendance_records(*)&order=meeting_date.asc`,
  )).filter((session: any) =>
    attendanceDomain.isUnreconciledMeeting(session.meeting_date, baseline.periodEnd, meetingDate)
  );
  const overlay: Record<string, { late: number; proxy: number; absence: number }> = {};
  for (const member of members) overlay[member.attendanceId] = { late: 0, proxy: 0, absence: 0 };
  for (const session of overlaySessions) {
    for (const record of session.attendance_records || []) {
      const member = record.member_id
        ? officialById.get(record.member_id)
        : provisionalById.get(record.provisional_member_id);
      if (!member) continue;
      const counts = operationalCounts(record);
      overlay[member.attendanceId].late += counts.late;
      overlay[member.attendanceId].proxy += counts.proxy;
      overlay[member.attendanceId].absence += counts.absence;
    }
  }
  const official: Record<string, { late: number; proxy: number; absence: number }> = {};
  const missing: string[] = [];
  for (const member of officialMembers) {
    const values: any = baseline.members.get(member.name);
    if (!values) missing.push(member.name);
    official[member.attendanceId] = values || { late: 0, proxy: 0, absence: 0 };
  }
  for (const member of provisionalMembers) {
    official[member.attendanceId] = { late: 0, proxy: 0, absence: 0 };
  }
  const line = await lineAttendanceState(currentSession, context);
  return {
    members: members.map(({ id, attendanceId, name, profession, provisional, joinedOn }: any) => ({
      id,
      attendanceId,
      name,
      profession,
      provisional,
      joinedOn: joinedOn || null,
    })),
    palms: {
      ready: missing.length === 0,
      importId: baseline.importId,
      periodStart: baseline.periodStart,
      periodEnd: baseline.periodEnd,
      importedAt: baseline.importedAt,
      source: baseline.source,
      official,
      missing,
    },
    overlay: {
      from: baseline.periodEnd,
      through: meetingDate,
      sessionCount: overlaySessions.length,
      totals: overlay,
    },
    session: currentSession ? {
      id: currentSession.id,
      meetingDate: currentSession.meeting_date,
      status: currentSession.status,
      primaryRecorder: people.get(currentSession.primary_recorder_id) || "",
      assistantRecorder: people.get(currentSession.assistant_recorder_id) || "",
      recorderConfirmed: currentSession.status === "confirmed",
      vpConfirmed: currentSession.status === "confirmed",
      confirmedAt: currentSession.confirmed_at,
      confirmedBy: people.get(currentSession.confirmed_by) || "",
      announcementSnapshot: currentSession.announcement_snapshot || "",
      rows: currentRecords
        .map((record: any) => apiAttendanceRow(record, officialById, provisionalById))
        .filter((row: any) => memberByAttendanceId.has(row.attendanceId)),
    } : null,
    history: sessions.map((session: any) => ({
      meetingDate: session.meeting_date,
      status: session.status,
      confirmedAt: session.confirmed_at,
    })),
    line,
  };
}

async function saveAttendanceSession(body: any, context: Context, { confirm = false, importing = false } = {}) {
  const meetingDate = String(body.meetingDate || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meetingDate)) throw new Error("例會日期格式不正確");
  if (meetingDate > taipeiDay()) throw new Error("例會日期不可在未來");
  const existingRows = await db(`attendance_sessions?meeting_date=eq.${meetingDate}&select=*&limit=1`);
  const existing = existingRows?.[0] || null;
  if (existing?.status === "confirmed") {
    if (importing) return existing;
    throw Object.assign(new Error("此週點名已由副主席確認，歷史紀錄為唯讀"), { status: 409 });
  }
  if (confirm) {
    leadership(context);
    if (!body.recorderConfirmed || !body.vpConfirmed) throw new Error("主要紀錄委員與副主席都必須完成確認");
  }
  const [recorderRows, memberRows, provisionalRows, baseline] = await Promise.all([
    db("committee_terms?status=eq.active&select=person_id,people!inner(display_name)"),
    db("members?status=eq.active&select=id,people!inner(display_name)"),
    db("provisional_members?status=eq.pending_palms&select=id,display_name"),
    latestAttendancePalms(),
  ]);
  const peopleByName = new Map(recorderRows.map((term: any) => [term.people.display_name, term.person_id]));
  const attendanceMembers = [
    ...memberRows.map((member: any) => ({
      attendanceId: `member:${member.id}`,
      memberId: member.id,
      provisionalMemberId: null,
      name: String(member.people.display_name || "").replace(/\s+/g, ""),
    })),
    ...(provisionalRows || []).map((member: any) => ({
      attendanceId: `provisional:${member.id}`,
      memberId: null,
      provisionalMemberId: member.id,
      name: String(member.display_name || "").replace(/\s+/g, ""),
    })),
  ];
  const membersByAttendanceId = new Map(attendanceMembers.map((member: any) => [member.attendanceId, member]));
  const membersByName = new Map<string, any[]>();
  for (const member of attendanceMembers) {
    if (!membersByName.has(member.name)) membersByName.set(member.name, []);
    membersByName.get(member.name)!.push(member);
  }
  const primaryRecorderId = peopleByName.get(body.primaryRecorder)
    || (peopleByName.get(context.name) ? context.personId : null);
  const assistantRecorderId = peopleByName.get(body.assistantRecorder) || null;
  if (!primaryRecorderId) throw new Error("請選擇當期副主席或會員委員作為主要紀錄人");
  if (assistantRecorderId && assistantRecorderId === primaryRecorderId) throw new Error("主要紀錄與協助點名不可為同一人");
  const now = new Date().toISOString();
  const sessionPayload: any = {
    meeting_date: meetingDate,
    status: "draft",
    primary_recorder_id: primaryRecorderId,
    assistant_recorder_id: assistantRecorderId,
    palms_report_import_id: baseline.importId,
    palms_period_start: baseline.periodStart,
    palms_period_end: baseline.periodEnd,
    announcement_snapshot: String(body.announcement || "").slice(0, 30000) || null,
  };
  const sessionRows = await db("attendance_sessions?on_conflict=meeting_date", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=representation" },
    body: JSON.stringify(sessionPayload),
  });
  const session = sessionRows[0];
  const officialRecords = new Map<string, any>();
  const provisionalRecords = new Map<string, any>();
  for (const row of (Array.isArray(body.rows) ? body.rows : []).slice(0, 100)) {
    const attendanceId = String(row.attendanceId || "");
    let member = membersByAttendanceId.get(attendanceId);
    if (!member && !attendanceId) {
      const legacyMatches = membersByName.get(String(row.name || "").replace(/\s+/g, "")) || [];
      if (legacyMatches.length === 1) member = legacyMatches[0];
    }
    if (!member) continue;
    const absent = Boolean(row.absent) && !Boolean(row.proxy);
    const proxy = Boolean(row.proxy);
    const payload = {
      session_id: session.id,
      member_id: member.memberId,
      provisional_member_id: member.provisionalMemberId,
      present_0630: absent ? false : Boolean(row.at630),
      present_0700: absent ? false : Boolean(row.at700),
      late: Boolean(row.late),
      left_early: Boolean(row.early),
      proxy,
      absent,
      presentation_completed: proxy ? true : Boolean(row.speech),
      name_badge: Boolean(row.badge),
      pin_badge: Boolean(row.pin),
      suit: Boolean(row.suit),
      camera_on: Boolean(row.camera),
      notes: String(row.note || "").slice(0, 1000) || null,
      updated_by: context.personId,
    };
    if (member.memberId) officialRecords.set(member.memberId, payload);
    else provisionalRecords.set(member.provisionalMemberId, payload);
  }
  if (officialRecords.size) {
    await db("attendance_records?on_conflict=session_id,member_id", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify([...officialRecords.values()]),
    });
  }
  if (provisionalRecords.size) {
    await db("attendance_records?on_conflict=session_id,provisional_member_id", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify([...provisionalRecords.values()]),
    });
  }
  if (confirm) {
    const confirmed = await db(`attendance_sessions?id=eq.${session.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({
        status: "confirmed",
        confirmed_by: context.personId,
        confirmed_at: now,
        announcement_snapshot: String(body.announcement || "").slice(0, 30000) || null,
      }),
    });
    return confirmed[0];
  }
  return session;
}

async function attendanceApi(request: Request, url: URL, context: Context) {
  if (request.method === "GET") {
    const meetingDate = url.searchParams.get("date") || taipeiDay();
    return attendanceState(meetingDate, context);
  }
  if (request.method !== "POST") throw Object.assign(new Error("不支援的操作"), { status: 405 });
  const body = await requestBody(request);
  if (body.action === "save-draft") {
    const session = await saveAttendanceSession(body, context);
    return { message: "本週點名草稿已保存至 Supabase", session };
  }
  if (body.action === "confirm") {
    const session = await saveAttendanceSession(body, context, { confirm: true });
    return { message: "本週點名已由副主席確認；後續週次將納入 LINE 公告暫時累計", session };
  }
  if (body.action === "activate-line-test-group") {
    return assignLineTarget(String(body.targetId || ""), "attendance", "test", context);
  }
  if (body.action === "send-line") {
    return sendLineAttendance(String(body.meetingDate || ""), context);
  }
  if (body.action === "reopen") {
    leadership(context);
    const meetingDate = String(body.meetingDate || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(meetingDate)) throw new Error("例會日期格式不正確");
    const existingRows = await db(`attendance_sessions?meeting_date=eq.${meetingDate}&select=*&limit=1`);
    const existing = existingRows?.[0];
    if (!existing) throw Object.assign(new Error("找不到這一週的點名紀錄"), { status: 404 });
    if (existing.status !== "confirmed") return { message: "本週紀錄已可編輯", session: existing };
    const reopened = await db(`attendance_sessions?id=eq.${existing.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({
        status: "draft",
        confirmed_by: null,
        confirmed_at: null,
      }),
    });
    return { message: "本週紀錄已重新開啟，修正後請再次完成雙重確認", session: reopened[0] };
  }
  if (body.action === "import-history") {
    leadership(context);
    const history = (Array.isArray(body.history) ? body.history : [])
      .filter((item: any) => item?.recorderConfirmed && item?.vpConfirmed)
      .slice(0, 30);
    let imported = 0;
    for (const item of history) {
      await saveAttendanceSession({
        ...item,
        announcement: item.announcement || "",
        recorderConfirmed: true,
        vpConfirmed: true,
      }, context, { confirm: true, importing: true });
      imported += 1;
    }
    return { message: `已匯入 ${imported} 筆既有已確認週次`, imported };
  }
  throw new Error("不支援的動作");
}

function monthlyDataBundleStatus(rows: any[], windows: any) {
  const { monthly, half, annual } = windows;
  const auditRows = rows.filter((row: any) => {
    const date = auditDate(row);
    return reportCategory(row) === "audit" && date && date >= monthly.start && date <= monthly.end;
  });
  const expectedAudits = expectedAuditWeeks(monthly.start, monthly.end);
  const items = [
    { type: "halfYear", label: "半年 PALMS", period: `${half.start} 至 ${half.end}`, complete: Boolean(latestByCategory(rows, "halfYear", half)), detail: latestByCategory(rows, "halfYear", half) ? "已上傳至 Private Storage" : "供燈號與關懷儀表板使用", accept: ".xls", multiple: false },
    { type: "annual", label: "一年 PALMS", period: `${annual.start} 至 ${annual.end}`, complete: Boolean(latestByCategory(rows, "annual", annual)), detail: latestByCategory(rows, "annual", annual) ? "已上傳至 Private Storage" : "供續約審查與全年數據使用", accept: ".xls", multiple: false },
    { type: "monthly", label: "單月 PALMS", period: `${monthly.start} 至 ${monthly.end}`, complete: Boolean(latestByCategory(rows, "monthly", monthly)), detail: latestByCategory(rows, "monthly", monthly) ? "已上傳並完成月會摘要" : "供月會與上月出席統計使用", accept: ".xls", multiple: false },
    { type: "audit", label: "每週審計資料", period: `${monthly.start} 至 ${monthly.end}`, complete: auditRows.length >= expectedAudits, detail: `已上傳 ${auditRows.length}／預計 ${expectedAudits} 份`, accept: ".xls", multiple: true },
  ];
  return {
    month: monthly.month,
    meetingMonth: windows.meetingMonth,
    effectiveOn: windows.effectiveOn,
    phase: windows.phase,
    items,
    completed: items.filter((item) => item.complete).length,
    total: items.length,
  };
}

async function monthlyDataStatus() {
  const rows = await reportImports();
  const cycle = analysisCycle();
  const active = monthlyDataBundleStatus(rows, operationalReportWindows(cycle.active.reportMonth));
  const preparation = cycle.preparation
    ? monthlyDataBundleStatus(rows, operationalReportWindows(cycle.preparation.reportMonth))
    : null;
  return { ...active, preparation, generatedAt: new Date().toISOString() };
}

function decodeBase64(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function sha256(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join("");
}

async function uploadRawFile(bytes: Uint8Array, storagePath: string) {
  await serviceFetch(`/storage/v1/object/raw-reports/${storagePath}`, {
    method: "POST",
    headers: { "Content-Type": "application/vnd.ms-excel", "x-upsert": "true" },
    body: bytes,
  });
}

async function insertReportImport(payload: any) {
  const rows = await db("report_imports", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify(payload),
  });
  return rows[0];
}

async function monthlyDataApi(request: Request, url: URL, context: Context) {
  leadership(context);
  if (request.method === "GET") return monthlyDataStatus();
  if (request.method !== "POST") throw Object.assign(new Error("不支援的操作"), { status: 405 });
  const body = await requestBody(request);
  const files = Array.isArray(body.files) ? body.files : [];
  if (!["halfYear", "annual", "monthly", "audit"].includes(body.type) || !files.length) throw new Error("請選擇要上傳的資料");
  if (body.type !== "audit" && files.length !== 1) throw new Error("此類資料每次只能上傳一份");
  if (files.length > 8) throw new Error("每次最多上傳 8 份檔案");
  const requestedReportMonth = String(body.reportMonth || "").trim();
  const { monthly, half, annual, meetingMonth, effectiveOn, phase } = operationalReportWindows(requestedReportMonth);
  const provisionalReconciliation = { promoted: [] as string[], blocked: [] as string[], unmatched: [] as string[] };
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    const bytes = decodeBase64(String(file?.dataBase64 || ""));
    if (!bytes.length || bytes.length > 8 * 1024 * 1024) throw new Error("檔案內容為空或超過 8MB");
    const text = new TextDecoder().decode(bytes);
    let period;
    let reportType;
    let parsed = null;
    if (body.type === "audit") {
      const audit = parseAuditWeekText(text, file.name || `第 ${index + 1} 份審計報告`);
      if (!audit.week || audit.week < monthly.start || audit.week > monthly.end) throw new Error(`審計報告 ${audit.week || "日期不明"} 不屬於 ${monthly.month}`);
      period = { start: audit.week, end: audit.week };
      reportType = "audit";
    } else {
      parsed = parsePalmsText(text, file.name || "PALMS");
      const expected = body.type === "halfYear" ? half : body.type === "annual" ? annual : monthly;
      if (parsed.period.start !== expected.start || parsed.period.end !== expected.end) {
        throw new Error(`報表期間是 ${parsed.period.start} 至 ${parsed.period.end}，本次需要 ${expected.start} 至 ${expected.end}`);
      }
      period = parsed.period;
      reportType = body.type === "monthly" ? "monthly_palms" : "half_year_palms";
    }
    const contentHash = await sha256(bytes);
    const storagePath = rawReportObjectPath({
      month: monthly.month,
      type: body.type,
      index,
      createdAt: Date.now(),
      sha256: contentHash,
    });
    await uploadRawFile(bytes, storagePath);
    const imported = await insertReportImport({
      report_type: reportType,
      period_start: period.start,
      period_end: period.end,
      storage_path: storagePath,
      sha256: contentHash,
      imported_by: context.personId,
      metadata: { category: body.type, originalFilename: file.name || "", uploadedBy: context.identity, reportMonth: monthly.month, meetingMonth, effectiveOn, phase },
    });
    if (body.type === "monthly") await saveMonthlyAttendance(parsed, imported.id, storagePath);
    if (body.type === "halfYear") {
      const reconciled = await reconcileProvisionalMembersWithPalms(parsed, imported.id, context);
      provisionalReconciliation.promoted.push(...reconciled.promoted);
      provisionalReconciliation.blocked.push(...reconciled.blocked);
      provisionalReconciliation.unmatched.push(...reconciled.unmatched);
    }
  }
  const reconciliationText = reconciliationMessage(provisionalReconciliation);
  return {
    message: `資料已驗證並安全上傳至 Supabase Private Storage${reconciliationText ? `；${reconciliationText}` : ""}`,
    provisionalReconciliation,
    status: await monthlyDataStatus(),
  };
}

async function renewalMetricsPayload(report: any, memberName: string, source: any) {
  const activeRows = await db("members?status=eq.active&select=people!inner(display_name)");
  const activeNames = new Set((activeRows || []).map((row: any) => String(row.people?.display_name || "").replace(/\s+/g, "")));
  const members = report.members.filter((member: any) => activeNames.has(String(member.name || "").replace(/\s+/g, "")));
  const normalizedName = memberName.replace(/\s+/g, "");
  const member = members.find((item: any) => String(item.name || "").replace(/\s+/g, "") === normalizedName);
  if (!member) throw Object.assign(new Error(`續約 PALMS 中找不到會員「${memberName}」，請確認報表期間與姓名`), { status: 409 });
  return {
    period: report.period,
    member: { name: memberName, metrics: normalizedPalmsMetrics(member) },
    averages: averagePalmsMetrics(members),
    memberCount: members.length,
    source: { importId: source.id, category: reportCategory(source), importedAt: source.imported_at },
  };
}

async function renewalDataApi(request: Request, url: URL, context: Context) {
  const body = request.method === "POST" ? await requestBody(request) : {};
  const periodStart = String(url.searchParams.get("periodStart") || body.periodStart || "");
  const periodEnd = String(url.searchParams.get("periodEnd") || body.periodEnd || "");
  const member = String(url.searchParams.get("member") || body.member || "").trim().slice(0, 100);
  if (!member) throw new Error("請指定續約會員");
  if (!validFullMonthPeriod(periodStart, periodEnd)) throw new Error("續約 PALMS 期間必須是 1～24 個完整月份");
  const period = { start: periodStart, end: periodEnd };
  if (request.method === "GET") {
    const rows = await reportImports();
    const source = reportForExactPeriod(rows, period);
    if (!source) throw Object.assign(new Error(`尚未上傳 ${periodStart} 至 ${periodEnd} 的續約 PALMS；不會改用其他期間資料`), { status: 409 });
    const report = parsePalmsText(await downloadReport(source), source.storage_path);
    return renewalMetricsPayload(report, member, source);
  }
  if (request.method !== "POST") throw Object.assign(new Error("不支援的操作"), { status: 405 });
  leadership(context);
  const files = Array.isArray(body.files) ? body.files : [];
  if (files.length !== 1) throw new Error("請選擇一份對應期間的續約 PALMS");
  const file = files[0];
  const bytes = decodeBase64(String(file?.dataBase64 || ""));
  if (!bytes.length || bytes.length > 8 * 1024 * 1024) throw new Error("檔案內容為空或超過 8MB");
  const report = parsePalmsText(new TextDecoder().decode(bytes), file.name || "續約 PALMS");
  if (report.period.start !== periodStart || report.period.end !== periodEnd) {
    throw new Error(`報表期間是 ${report.period.start} 至 ${report.period.end}，本案件需要 ${periodStart} 至 ${periodEnd}`);
  }
  const contentHash = await sha256(bytes);
  const storagePath = rawReportObjectPath({ month: periodEnd.slice(0, 7), type: "renewal", index: 0, createdAt: Date.now(), sha256: contentHash });
  await uploadRawFile(bytes, storagePath);
  const imported = await insertReportImport({
    report_type: "half_year_palms",
    period_start: periodStart,
    period_end: periodEnd,
    storage_path: storagePath,
    sha256: contentHash,
    imported_by: context.personId,
    metadata: { category: "renewal", originalFilename: file.name || "", uploadedBy: context.identity, member },
  });
  return { ...(await renewalMetricsPayload(report, member, imported)), message: "續約 PALMS 已驗證並保存至 Supabase Private Storage" };
}

function meetingToApi(row: any, names: Map<string, string>) {
  return {
    id: `meeting-${row.meeting_month.slice(0, 7)}`,
    meetingMonth: row.meeting_month.slice(0, 7),
    meetingDate: row.meeting_date,
    reportMonth: row.report_month.slice(0, 7),
    recorder: names.get(row.recorder_id) || "",
    attendees: (row.attendee_ids || []).map((id: string) => names.get(id)).filter(Boolean),
    status: row.status,
    attendance: row.attendance_summary || {},
    growth: row.growth_summary || {},
    care: row.care_summary || {},
    memberAssistance: row.member_assistance || "",
    motions: row.motions || "",
    conclusion: row.conclusion || "",
    followUps: row.follow_ups || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    updatedBy: row.care_summary?._updatedBy || "",
  };
}

const MONTHLY_FOLLOW_UP_DISPOSITION = "follow_up";
const MONTHLY_NON_RENEWAL_DISPOSITION = "non_renewal";
const MONTHLY_RENEWAL_RESUMED_AMENDMENT = "renewal_resumed";

function monthlyDecisionAmendments(item: any) {
  return Array.isArray(item?.decisionAmendments) ? item.decisionAmendments : [];
}

function isValidMonthlyIsoDate(value: unknown) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
  const [year, month, day] = String(value).split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isValidMonthlyRenewalDecisionAmendment(amendment: any) {
  const reason = String(amendment?.reason || "").trim();
  const owner = String(amendment?.owner || "").trim();
  const companion = String(amendment?.companion || "").trim();
  const correctedAt = String(amendment?.correctedAt || "").trim();
  const correctedBy = String(amendment?.correctedBy || "").trim();
  return amendment?.type === MONTHLY_RENEWAL_RESUMED_AMENDMENT
    && amendment?.fromDisposition === MONTHLY_NON_RENEWAL_DISPOSITION
    && amendment?.toDisposition === MONTHLY_FOLLOW_UP_DISPOSITION
    && /^[A-Za-z0-9._:-]{8,120}$/.test(String(amendment?.id || ""))
    && reason.length >= 2 && reason.length <= 500
    && Boolean(owner) && owner.length <= 100
    && companion.length <= 100
    && isValidMonthlyIsoDate(amendment?.dueDate)
    && Boolean(correctedAt) && Number.isFinite(Date.parse(correctedAt))
    && Boolean(correctedBy) && correctedBy.length <= 160
    && (!companion || companion !== owner);
}

function latestMonthlyRenewalDecisionAmendment(item: any) {
  const amendments = monthlyDecisionAmendments(item).filter(isValidMonthlyRenewalDecisionAmendment);
  return amendments.at(-1) || null;
}

function effectiveMonthlyCareDisposition(item: any) {
  return latestMonthlyRenewalDecisionAmendment(item)?.toDisposition || String(item?.disposition || "");
}

function isConfirmedMonthlyNonRenewal(item: any) {
  return item?.taskType === "renewal" && effectiveMonthlyCareDisposition(item) === MONTHLY_NON_RENEWAL_DISPOSITION;
}

function isMonthlyCareWaived(item: any) {
  return ["special", "midterm"].includes(item?.taskType) && effectiveMonthlyCareDisposition(item) === "no_follow_up";
}

function isValidMonthlyCareDisposition(item: any) {
  const disposition = String(item?.disposition || "");
  const amendments = monthlyDecisionAmendments(item);
  const baseValid = !disposition
    || disposition === MONTHLY_FOLLOW_UP_DISPOSITION
    || (item?.taskType === "renewal" && disposition === MONTHLY_NON_RENEWAL_DISPOSITION)
    || (["special", "midterm"].includes(item?.taskType) && disposition === "no_follow_up");
  return (item?.decisionAmendments === undefined || Array.isArray(item.decisionAmendments))
    && baseValid
    && amendments.length <= 1
    && (!amendments.length || (
      item?.taskType === "renewal"
      && disposition === MONTHLY_NON_RENEWAL_DISPOSITION
      && amendments.every(isValidMonthlyRenewalDecisionAmendment)
    ));
}

function applyMonthlyRenewalDecisionCorrection(item: any, correction: any) {
  if (!isValidMonthlyCareDisposition(item)) {
    throw Object.assign(new Error("原續約決議資料不完整，請重新整理後再試"), { status: 409 });
  }
  if (!isConfirmedMonthlyNonRenewal(item)) {
    throw Object.assign(new Error("只有目前仍為確認不續約的續約項目可以更正"), { status: 409 });
  }
  const amendment = {
    id: String(correction?.id || "").trim().slice(0, 120),
    type: MONTHLY_RENEWAL_RESUMED_AMENDMENT,
    fromDisposition: MONTHLY_NON_RENEWAL_DISPOSITION,
    toDisposition: MONTHLY_FOLLOW_UP_DISPOSITION,
    reason: String(correction?.reason || "").trim().slice(0, 500),
    owner: String(correction?.owner || "").trim().slice(0, 100),
    companion: String(correction?.companion || "").trim().slice(0, 100),
    dueDate: String(correction?.dueDate || "").trim().slice(0, 10),
    correctedAt: String(correction?.correctedAt || "").trim(),
    correctedBy: String(correction?.correctedBy || "").trim().slice(0, 160),
  };
  if (!isValidMonthlyRenewalDecisionAmendment(amendment)) {
    throw new Error("更正資料缺少原因、主責委員、日期或稽核資訊");
  }
  return {
    ...item,
    assignmentRequired: true,
    state: "scheduled",
    owner: amendment.owner,
    companion: amendment.companion,
    dueDate: amendment.dueDate,
    taskId: String(item?.taskId || "").trim().slice(0, 160),
    taskCreatedByMeeting: Boolean(item?.taskCreatedByMeeting),
    taskDeleted: false,
    syncMissing: false,
    decisionAmendments: [...monthlyDecisionAmendments(item), amendment],
  };
}

function normalizeMonthlyCareItems(items: any[]) {
  return items.map((item: any) => {
    if (isConfirmedMonthlyNonRenewal(item) || isMonthlyCareWaived(item)) {
      return {
        ...item,
        assignmentRequired: false,
        state: "done",
        owner: "",
        companion: "",
        dueDate: "",
        taskDeleted: false,
        syncMissing: false,
      };
    }
    if (effectiveMonthlyCareDisposition(item) === MONTHLY_FOLLOW_UP_DISPOSITION) return { ...item, assignmentRequired: true };
    return { ...item };
  });
}

function monthlyCareRequiresAssignment(item: any) {
  if (isConfirmedMonthlyNonRenewal(item) || isMonthlyCareWaived(item)) return false;
  if (effectiveMonthlyCareDisposition(item) === MONTHLY_FOLLOW_UP_DISPOSITION) return true;
  return item?.assignmentRequired !== false;
}

function monthlyCareTaskReference(record: any, item: any) {
  if (String(item.taskId || "").trim()) return String(item.taskId).trim().slice(0, 160);
  const careId = String(item.id || `${item.taskType}-${item.member}`)
    .normalize("NFKC")
    .replace(/[^\p{Letter}\p{Number}-]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "care";
  return `monthly-${String(record.id || "meeting").slice(0, 70)}-${careId}`.slice(0, 160);
}

function monthlyCareCorrectionTaskReference(record: any, item: any, sequence = 1) {
  const correctionId = String(latestMonthlyRenewalDecisionAmendment(item)?.id || "correction")
    .replace(/[^A-Za-z0-9-]+/g, "-")
    .slice(0, 45);
  const suffix = `-${correctionId}${sequence > 1 ? `-${sequence}` : ""}`;
  return `${monthlyCareTaskReference(record, { ...item, taskId: "" }).slice(0, 160 - suffix.length)}${suffix}`;
}

function monthlyCareTaskInput(record: any, item: any, id: string, context: Context, existing?: any, existingNotes = "") {
  const scheduledAt = String(item.dueDate).includes("T") ? item.dueDate : `${item.dueDate}T19:00`;
  const existingMeta: any = parseTaskJson(existing?.result_summary);
  const correction = latestMonthlyRenewalDecisionAmendment(item);
  const correctionNote = correction ? `月會結案後更正：${correction.reason}` : "";
  const notes = correction
    ? (String(existingNotes).split("\n").includes(correctionNote) ? String(existingNotes) : [String(existingNotes).trim(), correctionNote].filter(Boolean).join("\n"))
    : item.note || item.action || "";
  return {
    id,
    type: item.taskType,
    member: item.member,
    memberRecordId: existing?.member_id || "",
    profession: existingMeta.profession || "",
    scheduledAt,
    lead: item.owner,
    companions: item.companion ? [item.companion] : [],
    priority: existing ? (existingMeta.priority === "high" ? "high" : "normal") : item.taskType === "midterm" ? "normal" : "high",
    stage: existingMeta.stage || (item.taskType === "renewal"
      ? "續約訪談已排定"
      : item.taskType === "midterm"
        ? "期中關懷已排定"
        : "會員關懷已排定"),
    notes,
    completed: false,
    createdAt: new Date().toISOString(),
    createdBy: existingMeta.createdBy || context.name,
    source: existing ? existingMeta.localSource || "" : "monthly-meeting",
    sourceMeetingId: existing ? existingMeta.sourceMeetingId || "" : record.id,
    sourceCareId: existing ? existingMeta.sourceCareId || "" : item.id,
    ...(existing ? { _revision: Number(existing.revision) } : {}),
  };
}

async function ensureMonthlyCareTasks(record: any, context: Context, directory?: any, options: { onlyCareIds?: string[]; updateCareIds?: string[] } = {}) {
  const care = record?.care || {};
  const items = normalizeMonthlyCareItems(Array.isArray(care.items) ? care.items : []);
  const onlyCareIds = options.onlyCareIds?.length ? new Set(options.onlyCareIds) : null;
  const updateCareIds = new Set(options.updateCareIds || []);
  const actionable = items.filter((item: any) =>
    (!onlyCareIds || onlyCareIds.has(String(item.id || "")))
    && monthlyCareRequiresAssignment(item)
    && item.taskDeleted !== true
    && ["pending", "scheduled", "active"].includes(String(item.state || "pending"))
    && ["renewal", "midterm", "special"].includes(String(item.taskType || ""))
    && String(item.member || "").trim()
    && String(item.owner || "").trim()
    && String(item.dueDate || "").trim()
  );
  if (!actionable.length) return { record: { ...record, care: { ...care, items } }, created: 0, linked: 0, updated: 0, unlinked: 0 };

  const rows = await db(`tasks?source=eq.${TASK_SOURCE}&select=id,source_reference,member_id,category,title,status,revision,result_summary`);
  const deletedRows = await db(`deleted_task_references?source=eq.${TASK_SOURCE}&select=source_reference`);
  const privateDetailRows = updateCareIds.size ? await db("task_private_details?select=task_id,details") : [];
  const privateNotesByTaskId = new Map((privateDetailRows || []).map((row: any) => [row.task_id, parseTaskJson(row.details).notes || ""]));
  const deletedReferences = new Set((deletedRows || []).map((row: any) => row.source_reference));
  const byReference = new Map((rows || []).map((row: any) => [row.source_reference, row]));
  const directoryState = directory || await taskDirectory();
  let created = 0;
  let linked = 0;
  let updated = 0;
  let unlinked = 0;

  for (const item of actionable) {
    const updateExisting = updateCareIds.has(String(item.id || ""));
    let preferredReference = monthlyCareTaskReference(record, item);
    let existing = byReference.get(preferredReference);
    if (updateExisting && (deletedReferences.has(preferredReference) || existing?.status === "completed")) {
      let replacement: { reference: string; task?: any } | null = null;
      for (let sequence = 1; sequence <= 20; sequence += 1) {
        const reference = monthlyCareCorrectionTaskReference(record, item, sequence);
        if (deletedReferences.has(reference)) continue;
        const task = byReference.get(reference);
        if (task?.status === "completed") continue;
        replacement = { reference, task };
        break;
      }
      if (!replacement) {
        item.taskId = "";
        item.taskCreatedByMeeting = false;
        item.taskDeleted = true;
        item.syncMissing = true;
        item.state = "pending";
        unlinked += 1;
        continue;
      }
      preferredReference = replacement.reference;
      existing = replacement.task;
    }
    if (deletedReferences.has(preferredReference)) {
      item.taskId = "";
      item.taskCreatedByMeeting = false;
      item.taskDeleted = true;
      item.syncMissing = true;
      item.state = "pending";
      unlinked += 1;
      continue;
    }
    if (existing && (existing.category !== item.taskType || existing.title !== item.member)) {
      if (updateExisting) {
        throw Object.assign(new Error("更正後工作編號已被其他案件使用，請重新整理後再試"), { status: 409 });
      }
      item.taskId = "";
      item.taskCreatedByMeeting = false;
      preferredReference = monthlyCareTaskReference(record, item);
      existing = byReference.get(preferredReference);
    }
    if (!existing) {
      existing = (rows || []).find((row: any) => {
        const meta: any = parseTaskJson(row.result_summary);
        return (!updateExisting || row.status !== "completed") && (
          (meta.sourceMeetingId === record.id && meta.sourceCareId === item.id)
          || (row.status !== "completed" && row.category === item.taskType && row.title === item.member)
        );
      });
    }
    if (existing && (existing.category !== item.taskType || existing.title !== item.member)) {
      existing = undefined;
    }
    if (existing) {
      if (updateExisting) {
        await saveLeadershipTask(monthlyCareTaskInput(record, item, existing.source_reference, context, existing, privateNotesByTaskId.get(existing.id) || ""), context, directoryState);
        existing.status = "pending";
        existing.revision = Number(existing.revision || 0) + 1;
        updated += 1;
      }
      if (item.taskId !== existing.source_reference) linked += 1;
      item.taskId = existing.source_reference;
      item.taskCreatedByMeeting = parseTaskJson(existing.result_summary).localSource === "monthly-meeting";
      if (existing.status === "completed") item.state = "done";
      continue;
    }

    try {
      await saveLeadershipTask(monthlyCareTaskInput(record, item, preferredReference, context), context, directoryState);
    } catch (error) {
      if (String((error as any)?.message).includes("TASK_DELETED")) {
        item.taskId = "";
        item.taskCreatedByMeeting = false;
        item.taskDeleted = true;
        item.syncMissing = true;
        item.state = "pending";
        unlinked += 1;
        continue;
      }
      throw error;
    }
    item.taskId = preferredReference;
    item.taskCreatedByMeeting = true;
    if (item.state === "pending") item.state = "scheduled";
    const inserted = {
      source_reference: preferredReference,
      category: item.taskType,
      title: item.member,
      status: "pending",
      result_summary: JSON.stringify({
        localSource: "monthly-meeting",
        sourceMeetingId: record.id,
        sourceCareId: item.id,
      }),
    };
    rows.push(inserted);
    byReference.set(preferredReference, inserted);
    created += 1;
  }
  return { record: { ...record, care: { ...care, items } }, created, linked, updated, unlinked };
}

async function committeeMeetingsApi(request: Request, context: Context) {
  const settingsRows = await db("app_settings?key=eq.monthly_meeting&select=value&limit=1");
  const settings = settingsRows?.[0]?.value || { chapterSizeTarget: 51 };
  const peopleRows = await db("people?select=id,display_name");
  const names = new Map((peopleRows || []).map((person: any) => [person.id, person.display_name]));
  const ids = new Map((peopleRows || []).map((person: any) => [person.display_name, person.id]));
  if (request.method === "GET") {
    const filter = context.role === "committee" ? "&status=eq.final" : "";
    const rows = await db(`committee_meetings?select=*&order=meeting_date.desc${filter}`);
    return { settings, records: rows.map((row: any) => meetingToApi(row, names)), access: context.role === "committee" ? "history" : "manage" };
  }
  if (request.method !== "POST") throw Object.assign(new Error("不支援的操作"), { status: 405 });
  leadership(context);
  const body = await requestBody(request);
  if (body.action === "amend-renewal-decision") {
    const meetingId = String(body.meetingId || "");
    const careItemId = String(body.careItemId || "");
    if (!/^meeting-\d{4}-\d{2}$/.test(meetingId) || !careItemId) {
      throw new Error("更正的月會或續約項目不正確");
    }
    const meetingMonth = meetingId.slice("meeting-".length);
    const meetingRows = await db(`committee_meetings?meeting_month=eq.${meetingMonth}-01&status=eq.final&select=*&limit=1`);
    const meetingRow = meetingRows?.[0];
    if (!meetingRow) {
      throw Object.assign(new Error("續約決議更正只適用於已結案月會，不會修改月會草稿"), { status: 409 });
    }
    const current = meetingToApi(meetingRow, names);
    const currentItems = Array.isArray(current.care?.items) ? current.care.items : [];
    const matches = currentItems.map((item: any, index: number) => ({ item, index })).filter((entry: any) => entry.item.id === careItemId);
    if (matches.length !== 1) {
      throw Object.assign(new Error(matches.length ? "續約項目識別重複，請重新整理後再試" : "找不到要更正的續約項目"), { status: matches.length ? 409 : 404 });
    }
    const { item: currentItem, index: itemIndex } = matches[0];
    const correctionId = String(body.correction?.id || "").trim();
    if (monthlyDecisionAmendments(currentItem).some((amendment: any) => amendment.id === correctionId)) {
      return { record: current, alreadyApplied: true };
    }
    const now = new Date().toISOString();
    const correctedItem = applyMonthlyRenewalDecisionCorrection(currentItem, {
      ...(body.correction || {}),
      id: correctionId,
      correctedAt: now,
      correctedBy: context.identity,
    });
    const correctedItems = currentItems.map((item: any, index: number) => index === itemIndex ? correctedItem : item);
    const candidate = { ...current, care: { ...(current.care || {}), items: correctedItems } };
    if (JSON.stringify(candidate).length > 60_000) throw new Error("會議紀錄內容過大");
    const synced = await ensureMonthlyCareTasks(candidate, context, undefined, { onlyCareIds: [careItemId], updateCareIds: [careItemId] });
    const savedItem = synced.record.care.items.find((item: any) => item.id === careItemId);
    if (!savedItem?.taskId || savedItem.taskDeleted || savedItem.syncMissing) {
      throw Object.assign(new Error("更正後的續約工作尚未建立，正式月會紀錄未變更"), { status: 409 });
    }
    const patchedRows = await db(
      `committee_meetings?id=eq.${meetingRow.id}&status=eq.final&updated_at=eq.${encodeURIComponent(meetingRow.updated_at)}&select=*`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Prefer: "return=representation" },
        body: JSON.stringify({
          care_summary: { ...(synced.record.care || {}), _updatedBy: context.identity },
          updated_at: now,
        }),
      },
    );
    if (!patchedRows?.[0]) {
      throw Object.assign(new Error("月會紀錄已在其他裝置更新；工作已保留，請重新整理後再確認"), { status: 409 });
    }
    return {
      record: meetingToApi(patchedRows[0], names),
      task: { created: synced.created, linked: synced.linked, updated: synced.updated },
    };
  }
  if (body.action === "reconcile-care-tasks") {
    const rows = await db("committee_meetings?status=eq.draft&select=*&order=meeting_date.desc");
    const directory = await taskDirectory();
    let created = 0;
    let linked = 0;
    let unlinked = 0;
    for (const row of rows || []) {
      const current = meetingToApi(row, names);
      const result = await ensureMonthlyCareTasks(current, context, directory);
      created += result.created;
      linked += result.linked;
      unlinked += result.unlinked;
      if (!result.created && !result.linked && !result.unlinked) continue;
      await db(`committee_meetings?id=eq.${row.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({
          care_summary: { ...(result.record.care || {}), _updatedBy: context.identity },
        }),
      });
    }
    return { repaired: created, relinked: linked, unlinked };
  }
  if (body.action === "settings") {
    const target = Math.round(Number(body.chapterSizeTarget));
    if (!Number.isFinite(target) || target < 1 || target > 500) throw new Error("分會目標人數不正確");
    const value = { chapterSizeTarget: target, updatedAt: new Date().toISOString(), updatedBy: context.identity };
    await db("app_settings?on_conflict=key", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ key: "monthly_meeting", value, updated_by: context.personId }),
    });
    return { settings: value };
  }
  let record = body.record;
  if (!record || !/^meeting-\d{4}-\d{2}$/.test(String(record.id || "")) || record.meetingMonth !== String(record.id).slice("meeting-".length)) throw new Error("會議紀錄編號不正確");
  const existingMeetingRows = await db(`committee_meetings?meeting_month=eq.${record.meetingMonth}-01&select=*&limit=1`);
  if (existingMeetingRows?.[0]?.status === "final") {
    if (record.status === "final") return { record: meetingToApi(existingMeetingRows[0], names), alreadyFinal: true };
    throw Object.assign(new Error("已結案月會不能改回草稿；續約變更請使用專用更正"), { status: 409 });
  }
  const rawItems = Array.isArray(record.care?.items) ? record.care.items : [];
  if (rawItems.some((item: any) => monthlyDecisionAmendments(item).length)) {
    throw Object.assign(new Error("結案後續約更正只能使用專用操作，不能隨整份月會覆寫"), { status: 409 });
  }
  if (rawItems.some((item: any) => !isValidMonthlyCareDisposition(item))) throw new Error("確認不續約只能用於續約項目；不安排關懷只適用期中或特定會員關懷");
  const items = normalizeMonthlyCareItems(rawItems);
  record = { ...record, care: { ...(record.care || {}), items } };
  if (items.some((item: any) => monthlyCareRequiresAssignment(item) && item.owner && item.owner === item.companion)) throw new Error("負責委員與陪訪委員不能是同一人");
  if (record.status === "final" && items.some((item: any) => monthlyCareRequiresAssignment(item) && (!String(item.owner || "").trim() || !String(item.dueDate || "").trim()))) {
    throw new Error("需要後續行動的續約及輔導項目，都必須完成追蹤委員與排定日期後才能結案");
  }
  record = { ...record, care: { ...(record.care || {}), foundationSnapshot: await renewalFoundationsApi.snapshot(context) } };
  record = (await ensureMonthlyCareTasks(record, context)).record;
  const recorderId = ids.get(record.recorder) || context.personId;
  const attendeeIds = (record.attendees || []).map((name: string) => ids.get(name)).filter(Boolean);
  const now = new Date().toISOString();
  const payload: any = {
    meeting_month: `${record.meetingMonth}-01`,
    meeting_date: record.meetingDate,
    report_month: `${record.reportMonth}-01`,
    recorder_id: recorderId,
    attendee_ids: attendeeIds,
    status: record.status === "final" ? "final" : "draft",
    attendance_summary: record.attendance || {},
    growth_summary: record.growth || {},
    care_summary: { ...(record.care || {}), _updatedBy: context.identity },
    member_assistance: record.memberAssistance || "",
    motions: record.motions || "",
    conclusion: record.conclusion || "",
    follow_ups: record.followUps || "",
  };
  if (payload.status === "final") {
    payload.finalized_by = context.personId;
    payload.finalized_at = now;
  }
  const rows = await db("committee_meetings?on_conflict=meeting_month", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=representation" },
    body: JSON.stringify(payload),
  });
  return { record: meetingToApi(rows[0], names) };
}

function normalizedIdentityPart(value: unknown) {
  return String(value || "").normalize("NFKC").replace(/\s+/g, "").toLocaleLowerCase("zh-TW");
}

async function newMemberRegistrationState() {
  const [taskRows, stateRows, registrationRows, officialRows, peopleRows, correctionRows] = await Promise.all([
    db(`tasks?source=eq.${TASK_SOURCE}&category=eq.new&select=id,source_reference,title,result_summary,status,due_at,completed_at,created_at,lead_person_id&order=created_at.desc`),
    db("task_case_states?select=task_id,workflow"),
    db("provisional_members?select=*&order=registered_at.desc"),
    db("members?status=eq.active&select=id,profession,people!inner(display_name)"),
    db("people?select=id,display_name"),
    db("new_member_identity_corrections?select=*&order=id.desc"),
  ]);
  const latestCorrection = new Map<string, any>();
  for (const row of correctionRows || []) if (!latestCorrection.has(row.task_id)) latestCorrection.set(row.task_id, row);
  const taskIdentity = (row: any) => {
    const correction = row.status === "completed" ? latestCorrection.get(row.id) : null;
    return {
      name: String(correction?.corrected_name || row.title || "").trim(),
      profession: String(correction ? correction.corrected_profession : parseTaskJson(row.result_summary).profession || "").trim(),
    };
  };
  const states = new Map((stateRows || []).map((row: any) => [row.task_id, row.workflow || {}]));
  const registeredTasks = new Set((registrationRows || [])
    .filter((row: any) => row.status !== "cancelled")
    .map((row: any) => row.source_task_id));
  const people = new Map((peopleRows || []).map((row: any) => [row.id, row.display_name]));
  const eligibleCases = (taskRows || [])
    .filter((row: any) => row.status === "completed" && Boolean(states.get(row.id)?.closed) && !registeredTasks.has(row.id))
    .map((row: any) => {
      const identity = taskIdentity(row);
      return {
        taskId: row.source_reference,
        name: identity.name.replace(/\s+/g, ""),
        profession: identity.profession,
        completedAt: row.completed_at,
      };
    });
  const registrations = (registrationRows || []).map((row: any) => ({
    id: row.id,
    taskId: row.source_task_id,
    name: row.display_name,
    profession: row.profession,
    joinedOn: row.joined_on,
    status: row.status,
    registeredBy: people.get(row.registered_by) || "",
    registeredAt: row.registered_at,
    promotedAt: row.promoted_at,
    cancelledAt: row.cancelled_at,
  }));
  const pendingCount = registrations.filter((row: any) => row.status === "pending_palms").length;
  const liveRegistrations = new Map((registrationRows || [])
    .filter((row: any) => row.status !== "cancelled").map((row: any) => [row.source_task_id, row]));
  const correctableCases = (taskRows || [])
    .filter((row: any) => (liveRegistrations.get(row.id) as any)?.status !== "promoted")
    .map((row: any) => {
      const registration = liveRegistrations.get(row.id) as any;
      const identity = registration
        ? { name: registration.display_name, profession: registration.profession }
        : taskIdentity(row);
      return {
        taskId: row.source_reference,
        ...identity,
        scope: registration ? "registration" : row.status === "completed" ? "closed_case" : "open_case",
        lead: people.get(row.lead_person_id) || "",
        dueAt: row.due_at,
        wordSaved: Boolean((states.get(row.id) as any)?.wordSaved),
      };
    });
  const corrections = (correctionRows || []).slice(0, 30).map((row: any) => ({
    id: row.id,
    source: row.source,
    previousName: row.previous_name,
    previousProfession: row.previous_profession,
    name: row.corrected_name,
    profession: row.corrected_profession,
    correctedBy: people.get(row.corrected_by) || "",
    correctedAt: row.corrected_at,
  }));
  return {
    eligibleCases,
    correctableCases,
    corrections,
    registrations,
    officialCount: (officialRows || []).length,
    operationalCount: (officialRows || []).length + pendingCount,
    pendingCount,
  };
}

async function newMemberRegistrationApi(request: Request, context: Context) {
  leadership(context);
  if (request.method === "GET") return newMemberRegistrationState();
  if (request.method !== "POST") throw Object.assign(new Error("不支援的操作"), { status: 405 });
  const body = await requestBody(request);
  if (body.action === "correct") return correctNewMemberIdentity(body, context);
  if (body.action === "reconcile") {
    const message = await reconcileWithLatestPalms(context);
    return { message, state: await newMemberRegistrationState() };
  }
  if (body.action === "register") {
    const taskReference = String(body.taskId || "").trim();
    const profession = String(body.profession || "").trim().replace(/\s+/g, " ").slice(0, 200);
    const joinedOn = String(body.joinedOn || "");
    if (!taskReference) throw new Error("請選擇已完成的新會員案件");
    if (!profession) throw new Error("專業別必須填寫，供同名會員辨識與後續主檔使用");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(joinedOn) || joinedOn > taipeiDay()) throw new Error("入會確認日不正確或在未來");
    const taskRows = await db(`tasks?source=eq.${TASK_SOURCE}&source_reference=eq.${encodeURIComponent(taskReference)}&category=eq.new&status=eq.completed&select=id,title,result_summary&limit=1`);
    const task = taskRows?.[0];
    if (!task) throw new Error("此新會員案件尚未完成正式確認，不能登錄");
    const stateRows = await db(`task_case_states?task_id=eq.${task.id}&select=workflow&limit=1`);
    if (!stateRows?.[0]?.workflow?.closed) throw new Error("此新會員案件尚未正式結案，不能登錄");
    const correctionRows = await db(`new_member_identity_corrections?task_id=eq.${task.id}&select=corrected_name&order=id.desc&limit=1`);
    const name = String(correctionRows?.[0]?.corrected_name || task.title || "").normalize("NFKC").replace(/\s+/g, "").slice(0, 100);
    if (!name || normalizedIdentityPart(body.confirmName) !== normalizedIdentityPart(name)) {
      throw new Error("確認姓名不一致：請重新輸入完整姓名");
    }
    const [registrations, officialMembers] = await Promise.all([
      db("provisional_members?status=eq.pending_palms&select=display_name,profession,source_task_id"),
      db("members?status=eq.active&select=profession,people!inner(display_name)"),
    ]);
    const duplicatePending = (registrations || []).some((row: any) =>
      normalizedIdentityPart(row.display_name) === normalizedIdentityPart(name)
      && normalizedIdentityPart(row.profession) === normalizedIdentityPart(profession)
    );
    const duplicateOfficial = (officialMembers || []).some((row: any) =>
      normalizedIdentityPart(row.people?.display_name) === normalizedIdentityPart(name)
      && normalizedIdentityPart(row.profession) === normalizedIdentityPart(profession)
    );
    if (duplicatePending || duplicateOfficial) throw new Error("相同姓名與專業別已存在，不可重複登錄");
    const existingTask = (registrations || []).some((row: any) => row.source_task_id === task.id);
    if (existingTask) throw new Error("此新會員案件已完成登錄");
    await db("provisional_members", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({
        source_task_id: task.id,
        display_name: name,
        profession,
        joined_on: joinedOn,
        registered_by: context.personId,
      }),
    });
    return {
      message: `${name} 已加入點名名單；正式分析仍等待下一份 PALMS 唯一對帳`,
      state: await newMemberRegistrationState(),
    };
  }
  if (body.action === "cancel") {
    const id = String(body.id || "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("新會員登錄編號不正確");
    const rows = await db(`provisional_members?id=eq.${encodeURIComponent(id)}&status=eq.pending_palms&select=id,display_name&limit=1`);
    const registration = rows?.[0];
    if (!registration) throw new Error("此登錄已更新或已由 PALMS 升格，請重新整理");
    if (normalizedIdentityPart(body.confirmName) !== normalizedIdentityPart(registration.display_name)) {
      throw new Error("確認姓名不一致：未取消登錄");
    }
    await db(`provisional_members?id=eq.${registration.id}&status=eq.pending_palms`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({
        status: "cancelled",
        cancelled_by: context.personId,
        cancelled_at: new Date().toISOString(),
        cancellation_note: String(body.note || "副主席撤銷誤登錄").trim().slice(0, 500),
      }),
    });
    return {
      message: `${registration.display_name} 已移出後續點名名單；既有已確認週次仍保留`,
      state: await newMemberRegistrationState(),
    };
  }
  throw new Error("不支援的動作");
}

async function reconcileProvisionalMembersWithPalms(parsed: any, importId: string, context: Context) {
  const [pendingRows, officialRows] = await Promise.all([
    db("provisional_members?status=eq.pending_palms&select=id,display_name,profession"),
    db("members?status=eq.active&select=people!inner(display_name)"),
  ]);
  const match = matchPendingToPalms(
    pendingRows || [],
    (parsed?.members || []).map((member: any) => member.name),
    (officialRows || []).map((row: any) => row.people?.display_name),
  );
  const promoted: string[] = [];
  const blocked: string[] = match.ambiguous.map(({ item }: any) => `${item.display_name}（同名資料無法由 PALMS 唯一辨識）`);
  const unmatched: string[] = [
    ...match.suggestions.map(({ item, candidates }: any) => `${item.display_name}（PALMS 可能是：${candidates.join("、")}）`),
    ...match.missing.map(({ item }: any) => `${item.display_name}（這份 PALMS 找不到）`),
  ];
  for (const { item, palmsName } of match.matched) {
    try {
      await db("rpc/edge_promote_provisional_member_as_palms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          p_provisional_member_id: item.id,
          p_palms_name: palmsName,
          p_report_import_id: importId,
          p_actor: context.personId,
        }),
      });
      promoted.push(item.display_name === palmsName ? palmsName : `${item.display_name} → ${palmsName}`);
    } catch (error) {
      console.error("provisional PALMS promotion", item.id, error);
      blocked.push(`${item.display_name}（自動升格未完成，原登錄與點名紀錄保持不變）`);
    }
  }
  return { promoted, blocked, unmatched };
}

function reconciliationMessage(result: { promoted: string[]; blocked: string[]; unmatched: string[] }) {
  return [
    result.promoted.length ? `${result.promoted.join("、")} 已採用 PALMS 姓名並升格正式會員` : "",
    result.blocked.length ? `${result.blocked.join("、")} 暫不升格，請人工確認` : "",
    result.unmatched.length ? `${result.unmatched.join("、")} 尚未對上，請到「系統與個人設定 → 新會員登錄」更正為 PALMS 姓名` : "",
  ].filter(Boolean).join("；");
}

async function reconcileWithLatestPalms(context: Context) {
  const rows = await db("report_imports?report_type=eq.half_year_palms&select=*&order=period_end.desc,imported_at.desc&limit=20");
  const latest = (rows || []).find((row: any) => row.metadata?.category === "halfYear");
  if (!latest) return "目前沒有可比對的半年 PALMS，等下次上傳時自動比對";
  const parsed = parsePalmsText(await downloadReport(latest), latest.storage_path);
  const result = await reconcileProvisionalMembersWithPalms(parsed, latest.id, context);
  return `已比對 ${latest.period_start} 至 ${latest.period_end} 的 PALMS；${reconciliationMessage(result) || "沒有待對帳的新會員"}`;
}

async function correctNewMemberIdentity(body: any, context: Context) {
  const reference = String(body.taskId || "").trim();
  const name = String(body.name || "").normalize("NFKC").trim().replace(/\s+/g, " ");
  const profession = String(body.profession || "").trim().replace(/\s+/g, " ");
  if (!reference) throw new Error("請選擇要更正的新會員案件");
  if (!name || name.length > 100) throw new Error("姓名必須填寫，且不可超過 100 字");
  if (profession.length > 200) throw new Error("專業別不可超過 200 字");
  const [taskRows, officialRows, departedRows] = await Promise.all([
    db(`tasks?source=eq.${TASK_SOURCE}&source_reference=eq.${encodeURIComponent(reference)}&category=eq.new&select=id&limit=1`),
    db("members?status=eq.active&select=profession,people!inner(display_name)"),
    db("people?status=eq.departed&select=display_name"),
  ]);
  const task = taskRows?.[0];
  if (!task) throw new Error("找不到這筆新會員案件，請重新整理");
  if ((departedRows || []).some((row: any) => normalizedIdentityPart(row.display_name) === normalizedIdentityPart(name))) {
    throw Object.assign(new Error("此姓名已在離會名單，不能更正為離會會員"), { status: 409 });
  }
  if ((officialRows || []).some((row: any) => normalizedIdentityPart(row.people?.display_name) === normalizedIdentityPart(name)
    && normalizedIdentityPart(row.profession) === normalizedIdentityPart(profession))) {
    throw Object.assign(new Error("相同姓名與專業別已是正式會員，請確認是否選錯人"), { status: 409 });
  }
  let scope = "";
  try {
    scope = await db("rpc/edge_correct_new_member_identity", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        p_task_id: task.id,
        p_name: name,
        p_profession: profession,
        p_expected_name: String(body.expectedName || ""),
        p_expected_profession: String(body.expectedProfession || ""),
        p_actor: context.personId,
      }),
    });
  } catch (error) {
    const detail = String((error as any)?.message || "");
    const known: Record<string, string> = {
      IDENTITY_FOLLOWS_PALMS: "此會員已由 PALMS 對帳成為正式會員，姓名以 PALMS 為準，不能手動更正",
      IDENTITY_CONFLICT: "資料已在其他裝置更新，請重新整理後再更正",
      IDENTITY_UNCHANGED: "姓名與專業別都沒有變更",
      IDENTITY_INVALID: "姓名或專業別格式不正確；已登錄的新會員必須有專業別",
      provisional_members_unique_pending_identity: "相同姓名與專業別的新會員已在待對帳名單",
    };
    const code = Object.keys(known).find(key => detail.includes(key));
    if (code) throw Object.assign(new Error(known[code]), { status: 409 });
    throw error;
  }
  let palms = "";
  if (scope === "registration") {
    try {
      palms = `；${await reconcileWithLatestPalms(context)}`;
    } catch (error) {
      console.error("PALMS recheck after correction", error);
      palms = "；更正已保存，但重新比對 PALMS 未完成，可稍後再按一次比對";
    }
  }
  return { message: `已更正為 ${name}${profession ? `｜${profession}` : ""}${palms}`, state: await newMemberRegistrationState() };
}

async function memberDepartureState() {
  const [current, departed, tasks, preferences] = await Promise.all([
    db("members?status=eq.active&select=id,person_id,profession,people!inner(display_name)&order=created_at.asc"),
    db("members?status=eq.departed&select=id,person_id,departed_on,profession,people!inner(display_name,notes)&order=departed_on.desc"),
    db(`tasks?source=eq.${TASK_SOURCE}&category=eq.departure&select=member_id,status,due_at,completed_at,source_reference,created_at&order=created_at.desc`),
    db("departure_interview_preferences?select=member_id,disposition"),
  ]);
  const latestTaskByMember = new Map<string, any>();
  for (const task of tasks || []) {
    if (task.member_id && !latestTaskByMember.has(task.member_id)) latestTaskByMember.set(task.member_id, task);
  }
  const dispositionByMember = new Map((preferences || []).map((item: any) => [item.member_id, item.disposition]));
  return {
    currentMembers: current.map((row: any) => ({ memberId: row.id, personId: row.person_id, name: row.people.display_name, profession: row.profession || "" })),
    departed: departed.map((row: any) => {
      const task = latestTaskByMember.get(row.id);
      const interviewStatus = task
        ? task.status === "completed" ? "completed" : "scheduled"
        : dispositionByMember.get(row.id) === "waived" ? "waived" : "optional";
      return {
        memberId: row.id,
        personId: row.person_id,
        name: row.people.display_name,
        profession: row.profession || "",
        confirmedAt: row.departed_on,
        note: row.people.notes || "",
        interviewStatus,
        interviewTaskId: task?.source_reference || "",
        interviewScheduledAt: task?.due_at || "",
        interviewCompletedAt: task?.completed_at || "",
      };
    }),
  };
}

async function verifiedHistoricalDepartureCandidate(name: string) {
  const imports = await reportImports();
  const expectedHalf = monthWindow(-1, 6);
  const halfRow = latestByCategory(imports, "halfYear", expectedHalf);
  const expiryRow = latestByCategory(imports, "membership");
  if (!halfRow || !expiryRow) throw new Error("缺少本期半年 PALMS 或會員到期日報告，無法確認這筆名單差異");
  const [palms, expiry] = await Promise.all([
    downloadReport(halfRow).then((text) => parsePalmsText(text, halfRow.storage_path)),
    downloadReport(expiryRow).then((text) => parseExpiryText(text, expiryRow.storage_path)),
  ]);
  if (palms.members.some((member: any) => member.name === name)) throw new Error(`${name} 仍存在於本期 PALMS，不可由名單差異流程登記離會`);
  const candidate = expiry.members.find((member: any) => member.name === name);
  if (!candidate) throw new Error(`${name} 已不在目前的到期報告差異中，請重新產出分析`);
  return candidate;
}

async function memberDepartureApi(request: Request, context: Context) {
  leadership(context);
  if (request.method === "GET") return memberDepartureState();
  if (request.method !== "POST") throw Object.assign(new Error("不支援的操作"), { status: 405 });
  const body = await requestBody(request);
  if (body.action === "set-interview-disposition") {
    const memberId = String(body.memberId || "");
    const disposition = String(body.disposition || "");
    if (!UUID_REFERENCE.test(memberId) || !["optional", "waived"].includes(disposition)) {
      throw new Error("離會訪談設定不正確");
    }
    const rows = await db(`members?id=eq.${memberId}&status=eq.departed&select=id,people!inner(display_name)&limit=1`);
    const target = rows?.[0];
    if (!target) throw new Error("找不到指定的離會會員");
    if (disposition === "waived") {
      const scheduled = await db(`tasks?source=eq.${TASK_SOURCE}&category=eq.departure&member_id=eq.${memberId}&select=id,status&limit=1`);
      if (scheduled?.length) {
        throw Object.assign(new Error("此會員已有離會訪談排程或完成紀錄，不能標記為不安排"), { status: 409 });
      }
    }
    await db("departure_interview_preferences?on_conflict=member_id", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ member_id: memberId, disposition, updated_by: context.personId, updated_at: new Date().toISOString() }),
    });
    return {
      message: disposition === "waived" ? `${target.people.display_name} 已標記為不安排離會訪談` : `${target.people.display_name} 已恢復為可安排離會訪談`,
      state: await memberDepartureState(),
    };
  }
  const name = String(body.name || "").replace(/\s+/g, "");
  if (!name || String(body.confirmName || "").replace(/\s+/g, "") !== name) throw new Error("確認姓名不一致：請重新輸入完整姓名");
  const people = await db(`people?display_name=eq.${encodeURIComponent(name)}&select=id,status,notes&limit=1`);
  let person = people?.[0];
  const members = person ? await db(`members?person_id=eq.${person.id}&select=id,status,departed_on&limit=1`) : [];
  let member = members?.[0];
  if (body.action === "register") {
    const confirmedAt = String(body.confirmedAt || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(confirmedAt) || confirmedAt > taipeiDay()) throw new Error("離會確認日不正確或在未來");
    const note = String(body.note || "").trim().slice(0, 120);
    if (!member && body.source === "analysis-reconciliation") {
      const candidate = await verifiedHistoricalDepartureCandidate(name);
      const peopleRows = await db("people?on_conflict=display_name", {
        method: "POST",
        headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=representation" },
        body: JSON.stringify({ display_name: name, status: "departed", notes: note }),
      });
      person = peopleRows?.[0];
      if (!person?.id) throw new Error(`${name} 的歷史離會人員資料建立失敗`);
      const memberRows = await db("members?on_conflict=person_id", {
        method: "POST",
        headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=representation" },
        body: JSON.stringify({
          person_id: person.id,
          profession: candidate.occupation || "",
          membership_started_on: candidate.startDate || null,
          membership_expires_on: candidate.expiryDate || null,
          status: "departed",
          departed_on: confirmedAt,
        }),
      });
      member = memberRows?.[0];
      if (!member?.id) throw new Error(`${name} 的歷史離會會員資料建立失敗`);
      return { message: `${name} 已建立歷史離會紀錄；下次產出分析會自動排除`, historical: true, state: await memberDepartureState() };
    }
    if (!person) throw new Error(`${name} 不在會員主檔中`);
    if (!member) throw new Error(`${name} 沒有會員主檔`);
    if (member.status === "departed") return { message: `${name} 已在離會名單中；現役名錄已排除，仍可安排離會訪談`, state: await memberDepartureState() };
    await db(`members?id=eq.${member.id}`, { method: "PATCH", headers: { "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify({ status: "departed", departed_on: confirmedAt }) });
    await db(`people?id=eq.${person.id}`, { method: "PATCH", headers: { "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify({ status: "departed", notes: note }) });
    return { message: `${name} 已登記離會；現役名錄、人數與關懷選單已同步，離會訪談與歷史報表保留`, state: await memberDepartureState() };
  }
  if (body.action === "undo") {
    if (!person) throw new Error(`${name} 不在會員主檔中`);
    if (!member) throw new Error(`${name} 沒有會員主檔`);
    if (member.status !== "departed") throw new Error(`${name} 目前不是離會狀態`);
    await db(`members?id=eq.${member.id}`, { method: "PATCH", headers: { "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify({ status: "active", departed_on: null }) });
    await db(`people?id=eq.${person.id}`, { method: "PATCH", headers: { "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify({ status: "active" }) });
    return { message: `${name} 的離會登記已撤銷，會員主檔已還原`, state: await memberDepartureState() };
  }
  throw new Error("不支援的動作");
}

const MESSAGE_TEMPLATE_SETTINGS_KEY = "common_message_templates";

async function messageTemplateSettings() {
  const rows = await db(`app_settings?key=eq.${MESSAGE_TEMPLATE_SETTINGS_KEY}&select=value&limit=1`);
  return messageTemplateDomain.normalize(rows?.[0]?.value);
}

async function messageTemplatesApi(request: Request, context: Context) {
  leadership(context);
  const current = await messageTemplateSettings();
  if (request.method === "GET") return messageTemplateDomain.response(current);
  if (request.method !== "POST") throw Object.assign(new Error("不支援的操作"), { status: 405 });
  if (context.role !== "admin") {
    throw Object.assign(new Error("只有系統開發人員 Admin 可以修改正式文稿範本"), { status: 403 });
  }
  const body = await requestBody(request);
  if (body.action !== "save") throw new Error("不支援的文稿操作");
  const next = messageTemplateDomain.saveTemplate(current, String(body.templateId || ""), body.content, {
    updatedAt: new Date().toISOString(),
    updatedBy: context.identity,
  });
  await db("app_settings?on_conflict=key", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ key: MESSAGE_TEMPLATE_SETTINGS_KEY, value: next, updated_by: context.personId }),
  });
  return { ...messageTemplateDomain.response(next), message: "正式文稿範本已保存" };
}

async function encryptionKey() {
  const secret = Deno.env.get("FULIAN_AI_ENCRYPTION_KEY");
  if (!secret || secret.length < 32) throw new Error("AI 金鑰加密服務尚未完成設定");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string) {
  return decodeBase64(value);
}

async function encryptSecret(clear: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await encryptionKey(), new TextEncoder().encode(clear));
  return JSON.stringify({ v: 1, iv: bytesToBase64(iv), data: bytesToBase64(new Uint8Array(encrypted)) });
}

async function decryptSecret(envelopeText: string) {
  const envelope = JSON.parse(envelopeText);
  const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: base64ToBytes(envelope.iv) }, await encryptionKey(), base64ToBytes(envelope.data));
  return new TextDecoder().decode(clear);
}

async function aiStatus(personId: string) {
  const [profiles, credentials] = await Promise.all([
    db(`ai_profiles?person_id=eq.${personId}&select=default_provider&limit=1`),
    db(`ai_credentials?person_id=eq.${personId}&select=provider,key_suffix,updated_at`),
  ]);
  const byProvider = new Map((credentials || []).map((row: any) => [row.provider, row]));
  return {
    defaultProvider: profiles?.[0]?.default_provider || "openai",
    providers: Object.fromEntries(PROVIDERS.map((provider) => {
      const row: any = byProvider.get(provider);
      return [provider, { configured: Boolean(row), suffix: row?.key_suffix || "", updatedAt: row?.updated_at || "" }];
    })),
    storage: "Supabase 伺服器端 AES-GCM 加密保存・不寫入 GitHub",
  };
}

async function aiSettingsApi(request: Request, context: Context) {
  if (request.method === "GET") return aiStatus(context.personId);
  if (request.method !== "POST") throw Object.assign(new Error("不支援的操作"), { status: 405 });
  const body = await requestBody(request);
  if (!PROVIDERS.includes(body.defaultProvider)) throw new Error("預設 AI 平台不正確");
  for (const provider of PROVIDERS) {
    const value = String(body.keys?.[provider] || "").trim();
    if (!value) continue;
    if (value.length < 12 || value.length > 500) throw new Error(`${provider} API Key 格式或長度不正確`);
    await db("ai_credentials?on_conflict=person_id,provider", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ person_id: context.personId, provider, encrypted_payload: await encryptSecret(value), key_suffix: value.slice(-4), encryption_version: "aes-gcm-v1" }),
    });
  }
  for (const provider of Array.isArray(body.remove) ? body.remove : []) {
    if (PROVIDERS.includes(provider)) await db(`ai_credentials?person_id=eq.${context.personId}&provider=eq.${provider}`, { method: "DELETE" });
  }
  await db("ai_profiles?on_conflict=person_id", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ person_id: context.personId, default_provider: body.defaultProvider }),
  });
  return aiStatus(context.personId);
}

async function credential(personId: string, provider: Provider) {
  const rows = await db(`ai_credentials?person_id=eq.${personId}&provider=eq.${provider}&select=encrypted_payload&limit=1`);
  if (!rows?.[0]) throw new Error("此身分尚未綁定所選平台的 API Key，請先到設定完成綁定");
  return decryptSecret(rows[0].encrypted_payload);
}

function extractOpenAiText(data: any) {
  if (typeof data?.output_text === "string") return data.output_text.trim();
  return (data?.output || []).flatMap((item: any) => item?.content || []).filter((item: any) => item?.type === "output_text").map((item: any) => item.text).join("\n").trim();
}

function assertCompleteAiResponse(provider: Provider, payload: any) {
  const reason = provider === "openai"
    ? (payload?.status === "incomplete" ? payload?.incomplete_details?.reason || "incomplete" : "")
    : provider === "gemini"
      ? payload?.candidates?.[0]?.finishReason || ""
      : payload?.stop_reason || "";
  const complete = provider === "openai"
    ? !reason
    : provider === "gemini"
      ? !reason || reason === "STOP"
      : !reason || reason === "end_turn" || reason === "stop_sequence";
  if (complete) return;
  if (["max_output_tokens", "MAX_TOKENS", "max_tokens", "model_context_window_exceeded"].includes(reason)) {
    throw Object.assign(new Error("AI 平台回應達到長度上限，系統已阻止顯示不完整答案；請重新提問"), { status: 502 });
  }
  throw Object.assign(new Error(`AI 平台未完整產生回答（${String(reason).slice(0, 60)}）`), { status: 502 });
}

function temporaryGeminiFailure(response: Response, payload: any) {
  const message = String(payload?.error?.message || payload?.error?.status || "");
  return response.status === 429
    || response.status === 503
    || /high demand|try again later|temporar|resource_exhausted|unavailable/i.test(message);
}

function retryDelay(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function geminiAttemptTimeout(model: string, elapsedMs: number) {
  const remainingMs = GEMINI_EDGE_TOTAL_BUDGET_MS - elapsedMs;
  if (remainingMs < GEMINI_MIN_ATTEMPT_MS) return 0;
  const modelLimit = model.endsWith("-pro")
    ? GEMINI_PRO_ATTEMPT_TIMEOUT_MS
    : GEMINI_FLASH_ATTEMPT_TIMEOUT_MS;
  return Math.min(modelLimit, remainingMs);
}

async function fetchWithTimeout(url: string, options: RequestInit, timeoutMs: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function abortedRequest(error: unknown) {
  return (error as any)?.name === "AbortError";
}

function reviewModel(provider: Provider, requested: unknown) {
  if (provider !== "gemini") return MODELS[provider];
  const model = String(requested || DEFAULT_GEMINI_REVIEW_MODEL);
  if (!GEMINI_REVIEW_MODELS.has(model)) throw new Error("不支援的 Gemini 模型，請重新選擇");
  return model;
}

async function callProvider(provider: Provider, apiKey: string, system: string, prompt: string, maxTokens = 1000, selectedModel = MODELS[provider]) {
  let response;
  let payload: any;
  if (provider === "openai") {
    response = await fetch("https://api.openai.com/v1/responses", { method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ model: MODELS.openai, instructions: system, input: prompt, max_output_tokens: maxTokens }) });
    payload = await response.json().catch(() => ({}));
    if (response.ok) {
      assertCompleteAiResponse(provider, payload);
      return { text: extractOpenAiText(payload), model: MODELS.openai };
    }
  } else if (provider === "gemini") {
    const startedAt = Date.now();
    let attemptCount = 0;
    let lastAttemptTimedOut = false;
    for (let attempt = 0; attempt < GEMINI_MAX_ATTEMPTS; attempt += 1) {
      const timeoutMs = geminiAttemptTimeout(selectedModel, Date.now() - startedAt);
      if (!timeoutMs) break;
      attemptCount += 1;
      lastAttemptTimedOut = false;
      try {
        response = await fetchWithTimeout(`https://generativelanguage.googleapis.com/v1beta/models/${selectedModel}:generateContent`, { method: "POST", headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" }, body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: maxTokens } }) }, timeoutMs);
        payload = await response.json().catch(() => ({}));
      } catch (error) {
        if (!abortedRequest(error)) throw error;
        lastAttemptTimedOut = true;
        payload = { error: { status: "DEADLINE_EXCEEDED", message: "Gemini request timed out" } };
      }
      if (!lastAttemptTimedOut && response?.ok) {
        assertCompleteAiResponse(provider, payload);
        return { text: (payload?.candidates?.[0]?.content?.parts || []).map((part: any) => part?.text || "").join("\n").trim(), model: selectedModel };
      }
      if (!lastAttemptTimedOut && (!response || !temporaryGeminiFailure(response, payload))) break;
      if (lastAttemptTimedOut && selectedModel.endsWith("-pro")) break;
      if (attempt < GEMINI_MAX_ATTEMPTS - 1) {
        const delayMs = 1500 * (attempt + 1);
        const remainingAfterDelay = GEMINI_EDGE_TOTAL_BUDGET_MS - (Date.now() - startedAt) - delayMs;
        if (remainingAfterDelay < GEMINI_MIN_ATTEMPT_MS) break;
        await retryDelay(delayMs);
      }
    }
    if (lastAttemptTimedOut) {
      const modelHint = selectedModel.endsWith("-pro") ? "請改選 Flash 模型，或稍後再試" : "請改選另一個 Gemini 模型，或稍後再試";
      throw Object.assign(new Error(`Google Gemini（${selectedModel}）回應逾時；系統已在 Supabase 強制終止前主動取消。${modelHint}`), { status: 504 });
    }
    if (response && temporaryGeminiFailure(response, payload)) {
      throw Object.assign(new Error(`Google Gemini（${selectedModel}）目前流量過高，系統已嘗試 ${attemptCount} 次仍未成功。請改選另一個 Gemini 模型或稍後再試`), { status: 503 });
    }
  } else {
    response = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "Content-Type": "application/json" }, body: JSON.stringify({ model: MODELS.anthropic, max_tokens: maxTokens, system, messages: [{ role: "user", content: prompt }] }) });
    payload = await response.json().catch(() => ({}));
    if (response.ok) {
      assertCompleteAiResponse(provider, payload);
      return { text: (payload?.content || []).filter((item: any) => item?.type === "text").map((item: any) => item.text).join("\n").trim(), model: MODELS.anthropic };
    }
  }
  throw new Error(`AI 平台回應失敗：${String(payload?.error?.message || payload?.error?.status || `HTTP ${response?.status || "unknown"}`).slice(0, 180)}`);
}

function compactAiSource(source: any, queryContext: string) {
  const members = Array.isArray(source?.members) ? source.members : [];
  const matched = members.filter((member: any) => {
    const name = String(member?.name || "").replace(/\s+/g, "");
    return name && queryContext.replace(/\s+/g, "").includes(name);
  });
  if (!matched.length) return JSON.stringify(source).slice(0, 80000);
  return JSON.stringify({
    report: source.report || null,
    memberData: source.memberData || null,
    publishedVersion: source.publishedVersion || null,
    members: matched,
  });
}

async function latestPublished() {
  const rows = await db("analysis_snapshots?is_published=eq.true&select=*&order=period_end.desc,generated_at.desc&limit=1");
  return rows?.[0] || null;
}

async function activePublished() {
  const activePeriodEnd = operationalReportWindows().monthly.end;
  const rows = await db(`analysis_snapshots?is_published=eq.true&period_end=lte.${activePeriodEnd}&select=*&order=period_end.desc,generated_at.desc&limit=1`);
  return rows?.[0] || null;
}

async function withCurrentRoster(snapshot: any) {
  const rows = await db("members?status=eq.active&people.status=eq.active&select=id,profession,people!inner(display_name,status)");
  const projected = projectCurrentRoster(snapshot, rows.map((row: any) => ({ memberId: row.id, name: row.people.display_name, profession: row.profession || "" })));
  projected.memberData = { ...projected.memberData, count: projected.members.length, averages: averageMetrics(projected.members) };
  return projected;
}

async function currentPublished() {
  const published = await activePublished();
  return published?.snapshot ? { ...published, snapshot: await withCurrentRoster(published.snapshot) } : published;
}

async function loadPublishedFormSources(periodStart: string, periodEnd: string) {
  const imports = await reportImports();
  const halfPeriod = { start: periodStart, end: periodEnd };
  const annualPeriod = reportWindowEnding(periodEnd, 12);
  const half = latestByCategory(imports, "halfYear", halfPeriod);
  const annual = latestByCategory(imports, "annual", annualPeriod);
  const tenure = latestByCategory(imports, "tenure");
  const missing = [];
  if (!half) missing.push(`半年 PALMS（${halfPeriod.start} 至 ${halfPeriod.end}）`);
  if (!annual) missing.push(`一年 PALMS（${annualPeriod.start} 至 ${annualPeriod.end}）`);
  if (!tenure) missing.push("會齡報告");
  if (missing.length) throw new Error(`正式續約資料尚未完整：請先上傳${missing.join("、")}`);
  const [halfText, annualText, tenureText] = await Promise.all([downloadReport(half), downloadReport(annual), downloadReport(tenure)]);
  const halfReport = parsePalmsText(halfText, half.storage_path);
  const annualReport = parsePalmsText(annualText, annual.storage_path);
  const tenureReport = parseTenureText(tenureText, tenure.storage_path);
  if (halfReport.period.start !== halfPeriod.start || halfReport.period.end !== halfPeriod.end) throw new Error("半年 PALMS 期間與已發布分析不一致");
  if (annualReport.period.start !== annualPeriod.start || annualReport.period.end !== annualPeriod.end) throw new Error("一年 PALMS 期間與已發布分析不一致");
  return { halfReport, annualReport, tenureReport };
}

async function aiChatApi(request: Request, context: Context) {
  if (request.method !== "POST") throw Object.assign(new Error("不支援的操作"), { status: 405 });
  const body = await requestBody(request);
  const provider = body.provider as Provider;
  if (!PROVIDERS.includes(provider)) throw new Error("AI 平台不正確");
  const question = String(body.question || "").trim().slice(0, 2000);
  if (!question) throw new Error("請輸入問題");
  const published = await currentPublished();
  const source = published?.snapshot || {};
  const history = Array.isArray(body.history) ? body.history.slice(-6).map((item: any) => `${item.role === "assistant" ? "助手" : "使用者"}：${String(item.text || "").slice(0, 500)}`).join("\n") : "";
  const prompt = `${history ? `最近對話：\n${history}\n\n` : ""}本次問題：\n${question}\n\n[來源1] Supabase 已發佈會員分析快照\n${compactAiSource(source, `${history}\n${question}`)}`;
  const system = "你是富聯分會會員委員會系統內的查詢助手。只能依據提供的系統資料回答；資料不足時明確說請向中心區確認。不得代替投票、核准或處置會員。使用繁體中文，先直接回答結論，最多六個簡短條列並標示 [來源1]。資料期間之後的未來數值不得推測；例如新月份 PALMS 尚未上傳時，必須說明要等新報表才能確定。";
  const result = await callProvider(provider, await credential(context.personId, provider), system, prompt, 1800);
  if (!result.text) throw new Error("AI 平台未回傳可顯示的文字");
  return { answer: result.text, model: result.model, sources: [{ title: "最新已發佈會員分析快照", path: "Supabase/analysis_snapshots" }] };
}

async function loadEngineSources(reportMonth = "") {
  const imports = await reportImports();
  const { monthly: expectedMonth, half: expectedHalf, annual: expectedAnnual } = operationalReportWindows(reportMonth);
  const half = latestByCategory(imports, "halfYear", expectedHalf);
  const monthlyRow = latestByCategory(imports, "monthly", expectedMonth);
  const expiry = latestByCategory(imports, "membership");
  const tenure = latestByCategory(imports, "tenure");
  const annualRow = latestByCategory(imports, "annual", expectedAnnual);
  const missing = [];
  if (!half) missing.push(`半年 PALMS（${expectedHalf.start} 至 ${expectedHalf.end}）`);
  if (!annualRow) missing.push(`一年 PALMS（${expectedAnnual.start} 至 ${expectedAnnual.end}）`);
  if (!monthlyRow) missing.push(`單月 PALMS（${expectedMonth.start} 至 ${expectedMonth.end}）`);
  if (!expiry) missing.push("會員到期日報告");
  if (!tenure) missing.push("會齡報告");
  if (missing.length) throw new Error(`正式分析資料尚未完整：請先上傳${missing.join("、")}`);
  const [halfText, expiryText, tenureText, annualText] = await Promise.all([downloadReport(half), downloadReport(expiry), downloadReport(tenure), downloadReport(annualRow)]);
  const halfReport = parsePalmsText(halfText, half.storage_path);
  const expiryReport = parseExpiryText(expiryText, expiry.storage_path);
  const tenureReport = parseTenureText(tenureText, tenure.storage_path);
  const annual = parsePalmsText(annualText, annualRow.storage_path);
  const allAuditRows = imports.filter((row: any) => reportCategory(row) === "audit" && auditDate(row));
  const auditRows = allAuditRows.filter((row: any) => {
    const date = auditDate(row);
    return date >= expectedMonth.start && date <= expectedMonth.end;
  }).slice(0, 8);
  const expectedAudits = expectedAuditWeeks(expectedMonth.start, expectedMonth.end);
  if (auditRows.length < expectedAudits) throw new Error(`正式分析資料尚未完整：${expectedMonth.month} 每週審計報告預計 ${expectedAudits} 份，目前 ${auditRows.length} 份`);
  const audits = [];
  for (const row of auditRows) audits.push(parseAuditWeekText(await downloadReport(row), row.storage_path));
  const departedRows = await db("members?status=eq.departed&select=departed_on,people!inner(display_name)");
  const departed = departedRows.map((row: any) => ({ name: String(row.people.display_name).replace(/\s+/g, ""), confirmedAt: row.departed_on }));
  const [renewalRows, activeMemberRows, midtermRows, promotedRows, renewalCaseRows, renewalHistoryRows, meetingDecisionRows] = await Promise.all([
    db("membership_renewal_completions?revoked_at=is.null&select=id,member_id,prior_expiry_on,completed_on,source,confirmed_at&order=confirmed_at.desc"),
    db("members?status=eq.active&select=id,people!inner(display_name)"),
    db("tasks?source=eq.vice-chair-work-plan&category=eq.midterm&status=in.(pending,in_progress,completed)&select=id,member_id,title,status,created_at,due_at,completed_at,source_reference&order=created_at.desc"),
    db("provisional_members?status=eq.promoted&select=display_name,promoted_at"),
    db("cases?type=eq.renewal&select=id,type,member_id,stage,completed_at,created_at,analysis_snapshot_id&order=created_at.asc"),
    db("analysis_snapshots?is_published=eq.true&select=id,is_published,published_at,snapshot&order=published_at.desc"),
    db("committee_meetings?status=eq.final&select=id,meeting_month,status,updated_at,care_summary&order=meeting_month.asc"),
  ]);
  const renewalNames = new Map((activeMemberRows || []).map((row: any) => [row.id, String(row.people.display_name).replace(/\s+/g, "")]));
  const renewalCompletions = (renewalRows || []).map((row: any) => ({
    id: row.id,
    name: renewalNames.get(row.member_id) || "",
    priorExpiryOn: row.prior_expiry_on,
    completedOn: row.completed_on,
    source: row.source,
    confirmedAt: row.confirmed_at,
  })).filter((row: any) => row.name);
  const caseRenewals = resolveRenewalCaseCompletions({
    cases: renewalCaseRows, snapshots: renewalHistoryRows, members: activeMemberRows, asOf: taipeiDay(),
  });
  renewalCompletions.push(...caseRenewals.completions);
  const renewalDecisions = (meetingDecisionRows || []).flatMap((meeting: any) =>
    (Array.isArray(meeting.care_summary?.items) ? meeting.care_summary.items : [])
      .filter((item: any) => item.taskType === "renewal")
      .map((item: any) => ({
        meetingId: meeting.id, meetingMonth: meeting.meeting_month, status: meeting.status,
        careItemId: item.id, name: String(item.member || "").replace(/\s+/g, ""),
        deadline: String(item.detail || "").match(/續約截止\s*(\d{4}-\d{2}-\d{2})/)?.[1] || "",
        disposition: isValidMonthlyCareDisposition(item) ? effectiveMonthlyCareDisposition(item) : "invalid",
        recordedAt: meeting.updated_at,
      })));

  const midtermCompletions = (midtermRows || []).filter((row: any) => row.status === "completed" && row.completed_at).map((row: any) => ({
    name: renewalNames.get(row.member_id) || String(row.title || "").replace(/\s+/g, ""),
    completedAt: row.completed_at,
    sourceReference: row.source_reference,
  })).filter((row: any) => row.name && row.completedAt);
  const midtermTasks = (midtermRows || []).filter((row: any) => ["pending", "in_progress"].includes(row.status)).map((row: any) => ({
    id: row.id,
    name: renewalNames.get(row.member_id) || String(row.title || "").replace(/\s+/g, ""),
    status: row.status,
    createdAt: row.created_at,
    dueAt: row.due_at,
    scheduledAt: row.due_at,
    sourceReference: row.source_reference,
  })).filter((row: any) => row.name && row.createdAt);
  // 新會員先由本期半年 PALMS 唯一對帳升格；若中心區會籍／會齡來源仍是
  // 升格前匯入的舊快照，缺名只代表待同步。來源一旦於升格後更新仍缺名，
  // 引擎就恢復正式警示，避免永久靜音真正的名單異常。
  const officialSyncPending = (promotedRows || []).map((row: any) => {
    const promotedAt = Date.parse(String(row.promoted_at || ""));
    const fields = [
      Number.isFinite(promotedAt) && Date.parse(String(expiry.imported_at || "")) < promotedAt ? "expiry" : null,
      Number.isFinite(promotedAt) && Date.parse(String(tenure.imported_at || "")) < promotedAt ? "tenure" : null,
    ].filter(Boolean);
    return {
      name: String(row.display_name || "").replace(/\s+/g, ""),
      promotedAt: row.promoted_at,
      fields,
    };
  }).filter((row: any) => row.name && row.fields.length);
  const sources = [half, monthlyRow, expiry, tenure, ...(annualRow ? [annualRow] : []), ...auditRows].map((row: any) => ({ path: `Private Storage/${row.storage_path}`, sha256: row.sha256?.slice(0, 12) || null, modifiedAt: row.imported_at }));
  // A closed/reopened case also invalidates a previously reviewed draft.
  sources.push({ path: "System/renewal-case-closures", sha256: (await sha256Text(JSON.stringify(caseRenewals))).slice(0, 12), modifiedAt: null });
  sources.push({ path: "System/final-meeting-renewal-decisions", sha256: (await sha256Text(JSON.stringify(renewalDecisions))).slice(0, 12), modifiedAt: null });
  return {
    engine: buildAnalysisFromParsed({
      palms: halfReport,
      expiry: expiryReport,
      tenure: tenureReport,
      departed,
      annual,
      auditMonth: combineAuditWeeks(audits),
      auditMonthName: expectedMonth.month,
      renewalCompletions,
      renewalCaseEvidence: caseRenewals,
      renewalDecisions,
      midtermCompletions,
      midtermTasks,
      officialSyncPending,
      sources,
    }),
    formSources: { halfReport, annualReport: annual, tenureReport },
  };
}

async function analysisSnapshotApi(request: Request, context: Context) {
  if (request.method !== "GET") throw Object.assign(new Error("不支援的操作"), { status: 405 });
  const published = await activePublished();
  if (!published?.snapshot) throw Object.assign(new Error("Supabase 尚無已發佈的 BNI 分析資料"), { status: 503 });
  if (hasCompletePublishedMemberData(published.snapshot)) return withCurrentRoster(published.snapshot);
  const formSources = await loadPublishedFormSources(published.period_start, published.period_end);
  const pendingOfficialData = published.snapshot.officialDataPending
    || published.reconciliation?.pendingOfficialData
    || [];
  const enriched = enrichPublishedMemberData({
    members: published.snapshot.members || [],
    ...formSources,
    pendingOfficialData,
  });
  const repairedAt = new Date().toISOString();
  const snapshot = { ...published.snapshot, ...enriched, memberData: { ...enriched.memberData, repairedAt } };
  if (["admin", "vp"].includes(context.role)) {
    await db(`analysis_snapshots?id=eq.${published.id}&is_published=eq.true`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ snapshot, member_count: snapshot.members.length }),
    });
  }
  return withCurrentRoster(snapshot);
}

const REVIEW_SYSTEM = "你是 BNI 富聯分會會員委員會的月度分析審視員。引擎數據是唯一數據來源：不得重算分數、修改燈號或發明數據。審計觀察必須用關懷語言，不得指控。不得作資格處置、續約核准或投票建議。輸出繁體中文 Markdown 六區關懷報告；Mentor 一律寫「導師」，續約提醒依引擎採系統案件結案與當次週期排除，不等待中心區同步；已結案月會確認不續約者只排除當次續約提醒，不視為已續約或已離會，也不再建議追催續約。黃燈升綠建議必須引用引擎 monthlyActions 的本月引薦、一對一、培訓明確數量（含正常參與），不得只寫維持正常參與；只有 attendanceBlocksGreen 為真才能建議來賓或成交金額，並引用 attendanceReason 說明缺席扣分、基本三項全滿的最高總分與距 70 分缺口。結構性洞察應挑選審計對帳與觀察中值得提出的證據，附可能原因與具體關懷方向，不得留空或指控。結尾標注本報告為草稿，需副主席確認後才正式發佈。";

async function currentDraft() {
  const published = await latestPublished();
  if (published?.published_at) {
    // 發佈後保留較舊草稿供稽核，但移出可操作的 draft-* 集合，避免刪除
    // 最新草稿後，上一份舊草稿又浮上並被誤發。新發佈後才產生的草稿不受影響。
    await db(`analysis_snapshots?is_published=eq.false&analysis_version=like.draft-%25&generated_at=lte.${encodeURIComponent(published.published_at)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ analysis_version: `superseded-${Date.now()}` }),
    });
  }
  const rows = await db("analysis_snapshots?is_published=eq.false&analysis_version=like.draft-%25&select=*&order=generated_at.desc&limit=1");
  return rows?.[0] || null;
}

function assertAnalysisReconciled(engine: any) {
  const issues = Array.isArray(engine?.reconciliation?.issues) ? engine.reconciliation.issues : [];
  const blocking = issues.filter((issue: any) => issue?.level === "blocking");
  if (engine?.aborted || blocking.length) {
    throw Object.assign(new Error("對帳未通過，未產生草稿（先對帳，後分析）"), { status: 409, issues });
  }
}

function analysisSourceFingerprint(engine: any) {
  return JSON.stringify((engine?.meta?.sources || []).map((source: any) => [source.path, source.sha256 || null]).sort((left: any, right: any) => String(left[0]).localeCompare(String(right[0]))));
}

async function analysisDraftApi(request: Request, context: Context) {
  leadership(context);
  if (request.method === "GET") {
    const row = await currentDraft();
    return { draft: row?.snapshot?.draft || null };
  }
  if (request.method !== "POST") throw Object.assign(new Error("不支援的操作"), { status: 405 });
  const body = await requestBody(request);
  if (body.action === "generate") {
    const { engine } = await loadEngineSources(String(body.reportMonth || "").trim());
    assertAnalysisReconciled(engine);
    const previous = await currentDraft();
    const draft = { id: `draft-${Date.now()}`, status: "draft", engine, aiReview: null, feedback: previous?.snapshot?.draft?.engine?.meta?.period?.end === engine.meta.period.end ? previous.snapshot.draft.feedback || [] : [], createdAt: new Date().toISOString(), createdBy: context.identity };
    await db("analysis_snapshots", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ schema_version: "fulian.analysis-draft.v1", analysis_version: `draft-${Date.now()}`, period_start: engine.meta.period.start, period_end: engine.meta.period.end, generated_at: draft.createdAt, source_version: "supabase-private-storage", member_count: engine.reconciliation.counts.active, reconciliation: engine.reconciliation, snapshot: { draft }, is_published: false }),
    });
    return { draft };
  }
  const row = await currentDraft();
  if (!row?.snapshot?.draft) throw new Error("目前沒有分析草稿，請先產出分析");
  const draft = row.snapshot.draft;
  if (body.action === "confirm-renewal") {
    const name = String(body.name || "").replace(/\s+/g, "");
    const priorExpiryOn = String(body.priorExpiryOn || "");
    const completedOn = String(body.completedOn || "");
    if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(priorExpiryOn)) throw new Error("續約會員或原到期日不正確");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(completedOn) || completedOn > taipeiDay()) throw new Error("中心區完成日不正確或在未來");
    const radarItem = (draft.engine?.renewalRadar || []).find((item: any) => item.name === name && item.expiryDate === priorExpiryOn);
    if (!radarItem) throw Object.assign(new Error("這筆續約提醒已更新，請重新整理草稿後再確認"), { status: 409 });
    const memberRows = await db(`members?status=eq.active&select=id,membership_expires_on,people!inner(display_name)&people.display_name=eq.${encodeURIComponent(name)}&limit=1`);
    const member = memberRows?.[0];
    if (!member?.id) throw new Error(`${name} 不在現任會員主檔中`);
    if (member.membership_expires_on && member.membership_expires_on !== priorExpiryOn) {
      throw Object.assign(new Error("會員主檔到期日已更新，請重新產出分析後再確認"), { status: 409 });
    }
    await db("membership_renewal_completions?on_conflict=member_id,prior_expiry_on", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({
        member_id: member.id,
        prior_expiry_on: priorExpiryOn,
        completed_on: completedOn,
        source: "center-office",
        confirmed_by: context.personId,
        confirmed_at: new Date().toISOString(),
        revoked_at: null,
        revoked_by: null,
      }),
    });
    const { engine } = await loadEngineSources(String(draft.engine?.meta?.period?.end || "").slice(0, 7));
    assertAnalysisReconciled(engine);
    draft.engine = engine;
    draft.aiReview = null;
    draft.createdAt = new Date().toISOString();
    draft.createdBy = context.identity;
    await db(`analysis_snapshots?id=eq.${row.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ generated_at: draft.createdAt, reconciliation: engine.reconciliation, snapshot: { draft } }),
    });
    return { draft, message: `${name} 已記錄為中心區完成續約；本到期週期已自續約雷達移除` };
  }
  if (body.action === "revoke-renewal") {
    const completionId = String(body.completionId || "");
    const confirmation = (draft.engine?.renewalConfirmations || []).find((item: any) => item.id === completionId);
    if (!confirmation) throw Object.assign(new Error("這筆完成紀錄已更新，請重新整理草稿後再操作"), { status: 409 });
    if (confirmation.source === "case-closed") throw Object.assign(new Error("此提醒依系統續約案件結案排除；如需恢復，請依案件流程重新開案後重新產出分析"), { status: 409 });
    await db(`membership_renewal_completions?id=eq.${encodeURIComponent(completionId)}&revoked_at=is.null`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ revoked_at: new Date().toISOString(), revoked_by: context.personId }),
    });
    const { engine } = await loadEngineSources(String(draft.engine?.meta?.period?.end || "").slice(0, 7));
    assertAnalysisReconciled(engine);
    draft.engine = engine;
    draft.aiReview = null;
    draft.createdAt = new Date().toISOString();
    draft.createdBy = context.identity;
    await db(`analysis_snapshots?id=eq.${row.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ generated_at: draft.createdAt, reconciliation: engine.reconciliation, snapshot: { draft } }),
    });
    return { draft, message: `${confirmation.name} 的中心區完成確認已撤銷，續約提醒已恢復` };
  }
  if (body.action === "reject") {
    const reason = String(body.reason || "").trim().slice(0, 2000);
    if (!reason) throw new Error("退回重做必須附上原因");
    draft.feedback = [...(draft.feedback || []), { reason, at: new Date().toISOString(), by: context.identity }];
    await db(`analysis_snapshots?id=eq.${row.id}`, { method: "PATCH", headers: { "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify({ snapshot: { draft } }) });
    return { draft, message: "已記錄退回原因；重新執行 AI 審視時會一併帶入" };
  }
  if (body.action === "ai-review") {
    assertAnalysisReconciled(draft.engine);
    const provider = body.provider as Provider;
    if (!PROVIDERS.includes(provider)) throw new Error("AI 平台不正確");
    const model = reviewModel(provider, body.model);
    const previous = await latestPublished();
    const prompt = `前一期正式資料：\n${JSON.stringify(previous?.snapshot?.analysisReview || null)}\n\n副主席退回回饋：\n${JSON.stringify(draft.feedback || [])}\n\n本期引擎結果（唯一數據來源）：\n${JSON.stringify(draft.engine)}`;
    const result = await callProvider(provider, await credential(context.personId, provider), REVIEW_SYSTEM, prompt, REVIEW_MAX_TOKENS, model);
    draft.aiReview = { provider, model: result.model, text: result.text, generatedAt: new Date().toISOString(), promptChars: prompt.length, feedbackCount: (draft.feedback || []).length };
    await db(`analysis_snapshots?id=eq.${row.id}`, { method: "PATCH", headers: { "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify({ snapshot: { draft } }) });
    return { draft };
  }
  if (body.action === "codex-review") {
    assertAnalysisReconciled(draft.engine);
    const text = String(body.text || "").trim();
    const sectionCount = (text.match(/^##\s+/gm) || []).length;
    if (text.length < 1200 || text.length > 40_000) throw new Error("Codex 細部審視須為 1,200 至 40,000 字元的完整報告");
    if (sectionCount !== 6) throw new Error("Codex 細部審視須完整包含六個 Markdown 區段");
    if (!/本報告為草稿[\s\S]*副主席確認/.test(text)) throw new Error("Codex 細部審視結尾須標注本報告為草稿，並由副主席確認後發佈");
    draft.aiReview = {
      provider: "codex",
      model: "BNI 分析 Skill・人工深度審視",
      text,
      generatedAt: new Date().toISOString(),
      promptChars: JSON.stringify(draft.engine).length,
      feedbackCount: (draft.feedback || []).length,
      reviewedBy: context.identity,
    };
    await db(`analysis_snapshots?id=eq.${row.id}`, { method: "PATCH", headers: { "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify({ snapshot: { draft } }) });
    return { draft };
  }
  if (body.action === "publish") {
    assertAnalysisReconciled(draft.engine);
    if (!draft.aiReview) throw new Error("尚未執行 AI 審視，請先完成審視再發佈");
    const currentSources = await loadEngineSources(String(draft.engine?.meta?.period?.end || "").slice(0, 7));
    assertAnalysisReconciled(currentSources.engine);
    if (analysisSourceFingerprint(currentSources.engine) !== analysisSourceFingerprint(draft.engine)) {
      throw Object.assign(new Error("正式報表已在分析草稿產生後更新，請重新產出草稿再發佈"), { status: 409 });
    }
    const history = await db("analysis_snapshots?is_published=eq.true&select=id");
    const version = history.length + 1;
    const html = renderDashboard({ engine: draft.engine, aiReview: draft.aiReview, version, publishedAt: new Date().toISOString() });
    const snapshot: any = parseBniDashboard(html, { sourcePath: "Supabase/analysis_snapshots", sourceModifiedAt: new Date().toISOString() });
    const memberRows = await db("members?select=profession,membership_expires_on,people!inner(display_name)&status=eq.active");
    const master = new Map(memberRows.map((member: any) => [String(member.people.display_name).replace(/\s+/g, ""), member]));
    snapshot.members = draft.engine.members.map((member: any) => {
      const profile: any = master.get(member.name) || {};
      return {
        name: member.name,
        profession: profile.profession || "",
        expiryDate: profile.membership_expires_on || "",
        metrics: { givenIn: member.metrics.refGivenInternal, givenOut: member.metrics.refGivenExternal, visitors: member.metrics.visitors, oneToOne: Math.round(member.metrics.otoPerWeek * member.weeks), amount: member.metrics.tyfcb, education: member.metrics.ceu, substitutes: member.metrics.substitute },
        official: { weeks: member.weeks, componentScores: member.scores, score: member.total, light: member.light },
        score: member.total,
        light: member.light === "green" ? "綠燈" : member.light === "yellow" ? "黃燈" : member.light === "red" ? "紅燈" : "黑燈",
      };
    });
    snapshot.officialDataPending = draft.engine.reconciliation.pendingOfficialData || [];
    const publishedMemberData = enrichPublishedMemberData({
      members: snapshot.members,
      ...currentSources.formSources,
      pendingOfficialData: snapshot.officialDataPending,
    });
    snapshot.members = publishedMemberData.members;
    snapshot.memberData = publishedMemberData.memberData;
    snapshot.analysisReview = draft.aiReview;
    snapshot.publishedVersion = version;
    const reportMonth = String(draft.engine.meta.period.end).slice(0, 7);
    const effectiveOn = calendarDomain.analysisEffectiveOn(draft.engine.meta.period.end);
    const meetingMonth = String(effectiveOn).slice(0, 7);
    const scheduled = Boolean(effectiveOn && effectiveOn > taipeiDay());
    snapshot.analysisCycle = { reportMonth, meetingMonth, effectiveOn, status: scheduled ? "scheduled" : "active" };
    await db("analysis_snapshots", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ schema_version: "fulian.bni-analysis.v1", analysis_version: `v${version}`, period_start: draft.engine.meta.period.start, period_end: draft.engine.meta.period.end, generated_at: new Date().toISOString(), source_version: "supabase-private-storage", member_count: snapshot.members.length, reconciliation: draft.engine.reconciliation, snapshot, is_published: true, published_at: new Date().toISOString(), published_by: context.personId }),
    });
    await db(`analysis_snapshots?id=eq.${row.id}`, { method: "DELETE" });
    return {
      message: scheduled
        ? `已建立第 ${version} 版 ${meetingMonth} 月預備快照；將於 ${effectiveOn} 自動生效，目前會員關懷儀表板不變`
        : `已發佈第 ${version} 版分析快照，會員關懷儀表板已更新`,
      version,
      status: scheduled ? "scheduled" : "active",
      effectiveOn,
      meetingMonth,
    };
  }
  throw new Error("不支援的動作");
}

async function analysisSnapshotsApi(context: Context) {
  const rows = await db("analysis_snapshots?is_published=eq.true&select=id,analysis_version,period_start,period_end,published_at,published_by&order=published_at.asc");
  const active = await activePublished();
  const people = await db("people?select=id,display_name");
  const names = new Map(people.map((person: any) => [person.id, person.display_name]));
  const snapshots = rows.map((row: any, index: number) => {
    const effectiveOn = calendarDomain.analysisEffectiveOn(row.period_end);
    const status = row.id === active?.id ? "active" : effectiveOn > taipeiDay() ? "scheduled" : "history";
    return {
      version: Number(String(row.analysis_version).replace(/\D/g, "")) || index + 1,
      id: row.id,
      publishedAt: row.published_at,
      publishedBy: `${context.role}:${names.get(row.published_by) || "系統"}`,
      period: { start: row.period_start, end: row.period_end },
      reportMonth: String(row.period_end || "").slice(0, 7),
      meetingMonth: String(effectiveOn).slice(0, 7),
      effectiveOn,
      status,
    };
  });
  return {
    snapshots,
    latest: snapshots.find((item: any) => item.status === "active") || null,
    upcoming: snapshots.filter((item: any) => item.status === "scheduled").at(-1) || null,
  };
}

const TASK_SOURCE = "vice-chair-work-plan";
const TASK_TYPES = new Set(["renewal", "new", "midterm", "industry", "departure", "special"]);

function parseTaskJson(value: unknown) {
  if (!value) return {};
  try {
    const parsed = JSON.parse(String(value));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

async function currentCommitteeRoster() {
  const today = taipeiDay();
  const rows = await db(
    `committee_terms?status=eq.active&starts_on=lte.${today}`
      + `&or=(ends_on.is.null,ends_on.gte.${today})`
      + "&people.status=eq.active&select=id,person_id,role,starts_on,ends_on,has_voting_right,people!inner(display_name,status)&order=created_at.asc",
  );
  return (rows || []).map((row: any) => ({
    termId: row.id,
    personId: row.person_id,
    name: row.people?.display_name || "",
    role: row.role,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    hasVotingRight: Boolean(row.has_voting_right),
  })).sort((a: any, b: any) => (a.role === "vp" ? -1 : b.role === "vp" ? 1 : a.name.localeCompare(b.name, "zh-Hant")));
}

async function handoverMemberDirectory() {
  const rows = await db(
    "members?status=eq.active&people.status=eq.active&select=person_id,profession,people!inner(display_name,status)&order=created_at.asc",
  );
  return (rows || []).map((row: any) => ({
    personId: row.person_id,
    name: row.people?.display_name || "",
    profession: row.profession || "",
  })).filter((row: any) => row.personId && row.name);
}

async function handoverPlans() {
  const plans = await db("committee_handover_plans?select=*&order=created_at.desc&limit=8");
  const ids = (plans || []).map((plan: any) => plan.id).filter(Boolean);
  const members = ids.length
    ? await db(`committee_handover_members?plan_id=in.(${ids.join(",")})&select=plan_id,person_id,role,has_voting_right,people!inner(display_name)&order=created_at.asc`)
    : [];
  const byPlan = new Map<string, any[]>();
  for (const member of members || []) {
    if (!byPlan.has(member.plan_id)) byPlan.set(member.plan_id, []);
    byPlan.get(member.plan_id)!.push({
      personId: member.person_id,
      name: member.people?.display_name || "",
      role: member.role,
      hasVotingRight: Boolean(member.has_voting_right),
    });
  }
  return (plans || []).map((plan: any) => ({
    id: plan.id,
    effectiveOn: plan.effective_on,
    termEndsOn: plan.term_ends_on,
    status: plan.status,
    revision: Number(plan.revision || 1),
    createdAt: plan.created_at,
    updatedAt: plan.updated_at,
    executedAt: plan.executed_at,
    cancelledAt: plan.cancelled_at,
    roster: (byPlan.get(plan.id) || []).sort((a: any, b: any) => (a.role === "vp" ? -1 : b.role === "vp" ? 1 : a.name.localeCompare(b.name, "zh-Hant"))),
  }));
}

function normalizeHandoverRoster(input: any, members: any[]) {
  const memberById = new Map(members.map(member => [member.personId, member]));
  const roster = (Array.isArray(input) ? input : []).map((entry: any) => {
    const personId = String(entry?.personId || "").trim();
    const member = memberById.get(personId);
    return { personId, name: member?.name || "", role: String(entry?.role || "").trim() };
  });
  const validation = annualHandoverDomain.validateRoster(roster);
  if (!validation.valid || validation.roster.some((entry: any) => !memberById.has(entry.personId))) {
    throw Object.assign(new Error(validation.errors[0] || "下一屆名單包含非現任會員"), { status: 400 });
  }
  return validation.roster;
}

async function handoverImpact(currentRoster: any[], nextRoster: any[]) {
  const diff = annualHandoverDomain.rosterDiff(currentRoster, nextRoster);
  const outgoingIds = new Set([
    ...diff.outgoing.map((entry: any) => entry.personId),
    ...diff.roleChanges.map((entry: any) => entry.personId),
  ]);
  if (!outgoingIds.size) return { ...diff, impactedTasks: [], activeDecisionTasks: [] };
  const [tasks, assignments, people] = await Promise.all([
    db(`tasks?source=eq.${TASK_SOURCE}&status=in.(pending,in_progress)&handover_pending=eq.false&select=id,case_id,source_reference,title,category,lead_person_id,revision,result_summary&order=created_at.asc`),
    db("task_assignments?select=task_id,person_id,role"),
    db("people?select=id,display_name"),
  ]);
  const names = new Map((people || []).map((person: any) => [person.id, person.display_name]));
  const assignmentsByTask = new Map<string, any[]>();
  for (const assignment of assignments || []) {
    if (!assignmentsByTask.has(assignment.task_id)) assignmentsByTask.set(assignment.task_id, []);
    assignmentsByTask.get(assignment.task_id)!.push({
      personId: assignment.person_id,
      name: names.get(assignment.person_id) || "",
      role: assignment.role,
    });
  }
  const impactedTasks = (tasks || []).filter((task: any) => {
    const assigned = assignmentsByTask.get(task.id) || [];
    return outgoingIds.has(task.lead_person_id) || assigned.some(item => outgoingIds.has(item.personId));
  }).map((task: any) => {
    const meta: any = parseTaskJson(task.result_summary);
    const assigned = assignmentsByTask.get(task.id) || [{
      personId: task.lead_person_id,
      name: names.get(task.lead_person_id) || "",
      role: "lead",
    }];
    return {
      taskId: task.id,
      id: task.source_reference,
      member: task.title,
      type: task.category,
      stage: meta.stage || "",
      revision: Number(task.revision || 1),
      assignments: assigned,
    };
  });
  const impactedIds = impactedTasks.map((task: any) => task.taskId);
  const states = impactedIds.length
    ? await db(`task_case_states?task_id=in.(${impactedIds.join(",")})&select=task_id,workflow`)
    : [];
  const workflowByTask = new Map((states || []).map((row: any) => [row.task_id, row.workflow || {}]));
  const activeDecisionTasks = impactedTasks.filter((task: any) => {
    const workflow: any = workflowByTask.get(task.taskId) || {};
    return Boolean(workflow.feedbackNotified || workflow.votingOpen || workflow.voteNoticeSent || workflow.leadersSent || workflow.advisorStatus === "confirmed");
  });
  return { ...diff, impactedTasks, activeDecisionTasks };
}

async function annualHandoverState() {
  const [currentRoster, activeMembers, plans] = await Promise.all([
    currentCommitteeRoster(),
    handoverMemberDirectory(),
    handoverPlans(),
  ]);
  const plan = plans.find((item: any) => item.status === "scheduled") || null;
  const impact = plan ? await handoverImpact(currentRoster, plan.roster) : null;
  const activeIds = new Set(activeMembers.map((member: any) => member.personId));
  const inactivePlanMembers = plan?.roster?.filter((member: any) => !activeIds.has(member.personId)) || [];
  return {
    today: taipeiDay(),
    currentRoster,
    activeMembers,
    plan,
    impact,
    planIssues: inactivePlanMembers.length
      ? [`排定名單中 ${inactivePlanMembers.map((member: any) => member.name).join("、")} 已非現任會員，請重新選擇名單與未來生效日`]
      : [],
    history: plans.filter((item: any) => item.status !== "scheduled"),
  };
}

function handoverRpcError(error: unknown): never {
  const message = String((error as any)?.message || error);
  if (message.includes("HANDOVER_CONFLICT")) throw Object.assign(new Error("換屆設定已在其他裝置更新，請重新載入"), { status: 409 });
  if (message.includes("HANDOVER_DATE_NOT_FUTURE")) throw Object.assign(new Error("換屆生效日必須晚於今天"), { status: 409 });
  if (message.includes("HANDOVER_MEMBER_INACTIVE")) throw Object.assign(new Error("下一屆名單包含已非現任的會員，請重新選擇"), { status: 409 });
  if (message.includes("HANDOVER_ROSTER_DUPLICATE")) throw Object.assign(new Error("同一人不能在下一屆名單重複出現"), { status: 409 });
  if (message.includes("HANDOVER_ALREADY_DUE")) throw Object.assign(new Error("換屆已到生效日，不能再取消"), { status: 409 });
  if (message.includes("HANDOVER_NOT_FOUND")) throw Object.assign(new Error("找不到這筆換屆排程"), { status: 404 });
  if (message.includes("HANDOVER_ROSTER_INVALID")) throw Object.assign(new Error("下一屆必須有一位副主席及至少一位會員委員"), { status: 400 });
  throw error;
}

async function annualHandoverApi(request: Request, context: Context) {
  if (context.role !== "admin") throw Object.assign(new Error("只有系統開發人員 Admin 可以管理年度換屆"), { status: 403 });
  if (request.method === "GET") return annualHandoverState();
  if (request.method !== "POST") throw Object.assign(new Error("不支援的操作"), { status: 405 });
  const body = await requestBody(request);
  if (body.action === "cancel") {
    const planId = String(body.planId || "");
    if (!UUID_REFERENCE.test(planId)) throw new Error("換屆排程識別碼不正確");
    try {
      await db("rpc/edge_cancel_committee_handover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          p_plan_id: planId,
          p_actor: context.personId,
          p_expected_revision: Number(body.revision),
        }),
      });
    } catch (error) { handoverRpcError(error); }
    return { ...(await annualHandoverState()), message: "年度換屆排程已取消；目前名單與工作均未變更" };
  }
  if (!["preview", "save"].includes(body.action)) throw new Error("不支援的換屆操作");
  const effectiveOn = String(body.effectiveOn || "");
  if (!annualHandoverDomain.isoDateParts(effectiveOn) || effectiveOn <= taipeiDay()) {
    throw new Error("換屆生效日必須是晚於今天的有效日期");
  }
  const [currentRoster, activeMembers] = await Promise.all([currentCommitteeRoster(), handoverMemberDirectory()]);
  const roster = normalizeHandoverRoster(body.roster, activeMembers);
  const impact = await handoverImpact(currentRoster, roster);
  const preview = {
    effectiveOn,
    termEndsOn: annualHandoverDomain.termEndsOn(effectiveOn),
    roster,
    ...impact,
  };
  if (body.action === "preview") return { preview };
  try {
    await db("rpc/edge_schedule_committee_handover", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        p_effective_on: effectiveOn,
        p_roster: roster.map((entry: any) => ({ personId: entry.personId, role: entry.role })),
        p_actor: context.personId,
        p_expected_revision: body.revision == null ? null : Number(body.revision),
      }),
    });
  } catch (error) { handoverRpcError(error); }
  return { ...(await annualHandoverState()), message: `年度換屆已排定於 ${effectiveOn} 自動生效` };
}

function cleanTaskInput(value: any) {
  const id = String(value?.id || "").trim().slice(0, 160);
  const type = String(value?.type || "").trim();
  const member = String(value?.member || "").trim().slice(0, 100);
  const lead = String(value?.lead || "").trim().slice(0, 100);
  const companions = [...new Set((Array.isArray(value?.companions) ? value.companions : [])
    .map((name: unknown) => String(name || "").trim().slice(0, 100))
    .filter(Boolean))]
    .filter((name) => name !== lead)
    .slice(0, 2);
  const memberRecordId = String(value?.memberRecordId || "").trim();
  if (memberRecordId && !UUID_REFERENCE.test(memberRecordId)) throw new Error("案件會員識別碼格式不正確");
  if (!id || !TASK_TYPES.has(type) || !member || !lead) throw new Error("排程資料缺少有效的案件編號、類型、對象或主責人");
  return {
    id,
    type,
    member,
    memberRecordId,
    profession: String(value?.profession || "").trim().slice(0, 200),
    scheduledAt: String(value?.scheduledAt || "").trim().slice(0, 40),
    lead,
    companions,
    priority: value?.priority === "high" ? "high" : "normal",
    stage: String(value?.stage || "").trim().slice(0, 200),
    notes: String(value?.notes || "").trim().slice(0, 10000),
    completed: Boolean(value?.completed),
    completedAt: value?.completedAt ? String(value.completedAt).slice(0, 40) : null,
    completedBy: value?.completedBy ? String(value.completedBy).trim().slice(0, 100) : "",
    createdAt: value?.createdAt ? String(value.createdAt).slice(0, 40) : null,
    createdBy: value?.createdBy ? String(value.createdBy).trim().slice(0, 100) : "",
    localSource: value?.source ? String(value.source).slice(0, 100) : "",
    sourceMeetingId: value?.sourceMeetingId ? String(value.sourceMeetingId).slice(0, 160) : "",
    sourceCareId: value?.sourceCareId ? String(value.sourceCareId).slice(0, 160) : "",
    revision: Number.isSafeInteger(Number(value?._revision)) ? Number(value._revision) : null,
  };
}

async function taskDirectory() {
  const [people, members, terms] = await Promise.all([
    db("people?select=id,display_name,status"),
    db("members?select=id,status,profession,people!inner(display_name)"),
    db("committee_terms?status=eq.active&select=person_id,role,starts_on,ends_on,people!inner(display_name,status)"),
  ]);
  const today = taipeiDay();
  const activeCommittee = (terms || []).filter((term: any) =>
    term.people?.status === "active"
    && term.starts_on <= today
    && (!term.ends_on || term.ends_on >= today)
  );
  return {
    people,
    personById: new Map(people.map((person: any) => [person.id, person.display_name])),
    personByName: new Map(activeCommittee.map((term: any) => [term.people.display_name, term.person_id])),
    memberById: new Map(members.map((member: any) => [member.id, { id: member.id, name: member.people?.display_name, status: member.status, profession: member.profession || "" }])),
    activeMemberByName: new Map(members.filter((member: any) => member.status === "active").map((member: any) => [member.people?.display_name, member.id])),
    departureMemberByName: new Map(members.filter((member: any) => ["active", "departed"].includes(member.status)).map((member: any) => [member.people?.display_name, member.id])),
  };
}

async function taskResponse(context: Context) {
  const [rows, assignments, details, assignmentHistory, directory] = await Promise.all([
    db(`tasks?source=eq.${TASK_SOURCE}&select=*&order=created_at.asc`),
    db("task_assignments?select=task_id,person_id,role&order=assigned_at.asc"),
    db("task_private_details?select=task_id,details"),
    db("task_assignment_history?select=task_id,task_source_reference,event_type,previous_assignments,new_assignments,reason,actor_name_snapshot,occurred_at&order=occurred_at.asc"),
    taskDirectory(),
  ]);
  const assignmentByTask = new Map<string, any[]>();
  for (const assignment of assignments || []) {
    if (!assignmentByTask.has(assignment.task_id)) assignmentByTask.set(assignment.task_id, []);
    assignmentByTask.get(assignment.task_id)!.push(assignment);
  }
  const detailByTask = new Map((details || []).map((detail: any) => [detail.task_id, detail.details]));
  const historyByTask = new Map<string, any[]>();
  for (const event of assignmentHistory || []) {
    if (!event.task_id) continue;
    if (!historyByTask.has(event.task_id)) historyByTask.set(event.task_id, []);
    historyByTask.get(event.task_id)!.push({
      eventType: event.event_type,
      previousAssignments: event.previous_assignments || [],
      newAssignments: event.new_assignments || [],
      reason: event.reason || "",
      actor: event.actor_name_snapshot || "",
      occurredAt: event.occurred_at,
    });
  }
  const isLeader = ["admin", "vp"].includes(context.role);
  const tasks = (rows || []).map((row: any) => {
    const assigned = assignmentByTask.get(row.id) || [];
    const assignedIds = new Set(assigned.map((item: any) => item.person_id));
    const meta: any = parseTaskJson(row.result_summary);
    const privateMeta: any = isLeader || assignedIds.has(context.personId)
      ? parseTaskJson(detailByTask.get(row.id))
      : {};
    const companions = assigned
      .filter((item: any) => item.role === "companion")
      .map((item: any) => directory.personById.get(item.person_id))
      .filter(Boolean);
    return {
      id: row.source_reference,
      type: row.category,
      member: row.title,
      memberRecordId: row.member_id || "",
      memberStatus: directory.memberById.get(row.member_id)?.status || "",
      profession: meta.profession || "",
      scheduledAt: meta.scheduledAt || row.due_at || "",
      lead: directory.personById.get(row.lead_person_id) || "",
      companions,
      priority: meta.priority === "high" ? "high" : "normal",
      stage: meta.stage || "",
      notes: privateMeta.notes || "",
      completed: row.status === "completed",
      completedAt: row.completed_at || null,
      completedBy: meta.completedBy || directory.personById.get(row.completed_by) || "",
      createdAt: row.created_at,
      createdBy: meta.createdBy || "",
      handoverPending: Boolean(row.handover_pending),
      handoverPendingSince: row.handover_pending_since || null,
      handoverOriginalAssignments: row.handover_original_assignments || [],
      assignmentHistory: historyByTask.get(row.id) || [],
      _revision: Number(row.revision || 1),
      ...(meta.localSource ? { source: meta.localSource } : {}),
      ...(meta.sourceMeetingId ? { sourceMeetingId: meta.sourceMeetingId } : {}),
      ...(meta.sourceCareId ? { sourceCareId: meta.sourceCareId } : {}),
    };
  });
  return { tasks, syncedAt: new Date().toISOString() };
}

async function saveLeadershipTask(input: any, context: Context, directory: any) {
  const task = cleanTaskInput(input);
  if (task.type === "new" && directory.people.some((person: any) => person.display_name === task.member && person.status === "departed")) {
    throw new Error("此人已離會，不能以新會員案件繞過會籍狀態；離會訪談請選擇離會訪談類型");
  }
  const exactMember = task.memberRecordId ? directory.memberById.get(task.memberRecordId) : null;
  if (task.memberRecordId && (!exactMember || exactMember.name !== task.member)) {
    throw new Error("案件會員識別資料與姓名不一致，請重新選擇會員");
  }
  const memberId = task.type === "new"
    ? null
    : exactMember?.id || (task.type === "departure"
      ? directory.departureMemberByName.get(task.member)
      : directory.activeMemberByName.get(task.member)) || null;
  if (task.type !== "new" && !memberId) {
    throw new Error(`案件會員「${task.member}」不在正式會員名單`);
  }
  const selectedMember = memberId ? directory.memberById.get(memberId) : null;
  if (task.type !== "new" && task.type !== "departure" && selectedMember?.status !== "active") {
    throw new Error(`案件會員「${task.member}」不是現任會員`);
  }
  if (task.type === "departure" && !["active", "departed"].includes(selectedMember?.status)) {
    throw new Error(`離會訪談對象「${task.member}」不在現任或歷史離會名單`);
  }
  const leadId = directory.personByName.get(task.lead);
  if (!leadId) throw new Error(`主責人「${task.lead}」不在有效委員名單`);
  const companionIds = task.companions.map((name: string) => {
    const personId = directory.personByName.get(name);
    if (!personId) throw new Error(`陪訪人「${name}」不在有效委員名單`);
    return personId;
  });
  const dueAt = task.scheduledAt
    ? (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(task.scheduledAt)
      ? `${task.scheduledAt}${task.scheduledAt.length === 16 ? ":00" : ""}+08:00`
      : task.scheduledAt)
    : "";
  const meta = {
    profession: task.profession,
    scheduledAt: task.scheduledAt,
    priority: task.priority,
    stage: task.stage,
    createdBy: task.createdBy || context.name,
    completedBy: task.completedBy || (task.completed ? context.name : ""),
    localSource: task.localSource,
    sourceMeetingId: task.sourceMeetingId,
    sourceCareId: task.sourceCareId,
  };
  await db("rpc/edge_save_task", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      p_task: {
        id: task.id,
        type: task.type,
        member: task.member,
        completed: task.completed,
        completedAt: task.completedAt,
        dueAt,
        meta: JSON.stringify(meta),
        notes: task.notes,
      },
      p_actor: context.personId,
      p_lead: leadId,
      p_companions: companionIds,
      p_member: memberId,
      p_expected_revision: task.revision,
      p_import: Boolean(input?._legacyImport),
    }),
  });
}

async function completeAssignedTask(input: any, context: Context) {
  const task = cleanTaskInput(input);
  if (!["special", "midterm", "departure"].includes(task.type) || !task.completed) {
    throw Object.assign(new Error("此案件必須依正式流程完成，不能直接結案"), { status: 403 });
  }
  const rows = await db(`tasks?source=eq.${TASK_SOURCE}&source_reference=eq.${encodeURIComponent(task.id)}&select=id,title,category,lead_person_id,status,handover_pending,revision&limit=1`);
  const row = rows?.[0];
  if (!row || row.lead_person_id !== context.personId) throw Object.assign(new Error("只有此工作的主責委員可以完成"), { status: 403 });
  if (row.title !== task.member || row.category !== task.type) {
    throw Object.assign(new Error("案件會員或類型與正式任務不一致，請重新整理後再操作"), { status: 409 });
  }
  if (row.status === "completed") return;
  if (row.handover_pending) throw Object.assign(new Error("此工作正在換屆待指派，請由副主席或 Admin 先完成集中交接"), { status: 409 });
  if (task.revision !== Number(row.revision)) {
    throw Object.assign(new Error("這項工作已在其他裝置更新，請重新整理後再操作"), { status: 409 });
  }
  if (task.type !== "special") {
    const states = await db(`task_case_states?task_id=eq.${row.id}&select=workflow,draft&limit=1`);
    const files=await db(`task_case_files?task_id=eq.${row.id}&select=*&limit=1`);
    const verified=await renewalWorkflow({access:{task:row},workflow:states?.[0]?.workflow||{},draft:states?.[0]?.draft||{},files:files?.[0],sha256Text});
    if (!verified.wordSaved) {
      throw Object.assign(new Error("訪談 Word 尚未成功保存，不能結案"), { status: 409 });
    }
  }
  const updated = await db(`tasks?id=eq.${row.id}&revision=eq.${row.revision}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify({
      status: "completed",
      completed_at: task.completedAt || new Date().toISOString(),
      completed_by: context.personId,
      revision: Number(row.revision) + 1,
    }),
  });
  if (!updated?.length) throw Object.assign(new Error("這項工作已在其他裝置更新，請重新整理後再操作"), { status: 409 });
}

async function completeRecordOnlyTask(sourceReference: string, context: Context) {
  const id = String(sourceReference || "").trim();
  if (!id) throw new Error("缺少要完成的案件編號");
  const rows = await db(
    `tasks?source=eq.${TASK_SOURCE}&source_reference=eq.${encodeURIComponent(id)}&select=id,title,category,lead_person_id,status,handover_pending,revision&limit=1`,
  );
  const row = rows?.[0];
  if (!row) throw Object.assign(new Error("找不到指定案件"), { status: 404 });
  if (!["midterm", "departure"].includes(row.category)) {
    throw Object.assign(new Error("此案件必須依正式回饋與投票流程完成"), { status: 409 });
  }
  const leadership = ["admin", "vp"].includes(context.role);
  if (!leadership && row.lead_person_id !== context.personId) {
    throw Object.assign(new Error("只有副主席、Admin 或本案主要負責人可以完成"), { status: 403 });
  }
  if (row.status === "completed") return;
  if (row.handover_pending) throw Object.assign(new Error("此工作正在換屆待指派，請先完成集中交接"), { status: 409 });
  const states = await db(`task_case_states?task_id=eq.${row.id}&select=workflow,draft&limit=1`);
  const workflow = states?.[0]?.workflow || {};
  const packFiles=await db(`task_case_files?task_id=eq.${row.id}&select=*&limit=1`);
  const verified=await renewalWorkflow({access:{task:row},workflow,draft:states?.[0]?.draft||{},files:packFiles?.[0],sha256Text});
  if (!verified.wordSaved || !verified.closed) {
    throw Object.assign(new Error("訪談 Word 或案件階段尚未成功保存，不能結案"), { status: 409 });
  }
  const updated = await db(`tasks?id=eq.${row.id}&revision=eq.${row.revision}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify({
      status: "completed",
      completed_at: new Date().toISOString(),
      completed_by: context.personId,
      revision: Number(row.revision) + 1,
    }),
  });
  if (updated?.length) return;
  const latest = await db(`tasks?id=eq.${row.id}&select=status&limit=1`);
  if (latest?.[0]?.status === "completed") return;
  throw Object.assign(new Error("案件剛由其他裝置更新，請重新操作完成訪談"), { status: 409 });
}

function storageObjectDeletePath(bucketId: string, objectPath: string) {
  const bucket = encodeURIComponent(String(bucketId || ""));
  const path = String(objectPath || "").split("/").map(segment => encodeURIComponent(segment)).join("/");
  return `/storage/v1/object/${bucket}/${path}`;
}

async function queueStorageDeletionJobs(sourceReference: string, deletedTaskId: string, files: any[]) {
  if (!files?.length) return [];
  return db("storage_deletion_jobs?on_conflict=bucket_id,object_path", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=representation" },
    body: JSON.stringify(files.map((file: any) => ({
      source_reference: sourceReference,
      deleted_task_id: deletedTaskId,
      bucket_id: file.bucket_id || "case-files",
      object_path: file.object_path,
      status: "pending",
      last_error: null,
      deleted_at: null,
    }))),
  });
}

async function performStorageDeletionJobs(jobs: any[]) {
  const outcomes = [];
  for (const job of jobs || []) {
    const attemptedAt = new Date().toISOString();
    try {
      const response = await fetch(`${supabaseUrl}${storageObjectDeletePath(job.bucket_id, job.object_path)}`, {
        method: "DELETE",
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      });
      if (!response.ok && response.status !== 404) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.message || payload.error || `Storage HTTP ${response.status}`);
      }
      await db(`storage_deletion_jobs?id=eq.${job.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({
          status: "deleted",
          attempt_count: Number(job.attempt_count || 0) + 1,
          attempted_at: attemptedAt,
          deleted_at: attemptedAt,
          last_error: null,
        }),
      });
      outcomes.push({ objectPath: job.object_path, status: "deleted" });
    } catch (error) {
      const message = String((error as Error)?.message || error).slice(0, 1000);
      await db(`storage_deletion_jobs?id=eq.${job.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({
          status: "failed",
          attempt_count: Number(job.attempt_count || 0) + 1,
          attempted_at: attemptedAt,
          last_error: message,
        }),
      });
      outcomes.push({ objectPath: job.object_path, status: "failed", error: message });
    }
  }
  return outcomes;
}

async function reassignHandoverTasks(input: any, context: Context) {
  leadership(context);
  const assignments = Array.isArray(input) ? input : [];
  if (!assignments.length || assignments.length > 250) throw new Error("請至少選擇一筆待交接工作");
  const [directory, rows] = await Promise.all([
    taskDirectory(),
    db(`tasks?source=eq.${TASK_SOURCE}&handover_pending=eq.true&status=in.(pending,in_progress)&select=id,source_reference,revision`),
  ]);
  const taskByReference = new Map((rows || []).map((row: any) => [row.source_reference, row]));
  if (assignments.length !== taskByReference.size) {
    throw Object.assign(new Error("待交接清單已變更，請重新整理後一次確認全部指派"), { status: 409 });
  }
  const seen = new Set<string>();
  const payload = assignments.map((assignment: any) => {
    const reference = String(assignment?.id || "").trim();
    const task = taskByReference.get(reference);
    if (!reference || seen.has(reference) || !task) throw Object.assign(new Error("待交接工作已變更，請重新整理"), { status: 409 });
    seen.add(reference);
    const lead = String(assignment?.lead || "").trim();
    const companions = [...new Set((Array.isArray(assignment?.companions) ? assignment.companions : [])
      .map((name: unknown) => String(name || "").trim()).filter(Boolean))];
    if (!lead || companions.length > 2 || companions.includes(lead)) throw new Error("每筆工作需指定一位主責，陪訪最多兩位且不可重複");
    const leadPersonId = directory.personByName.get(lead);
    const companionPersonIds = companions.map(name => directory.personByName.get(name));
    if (!leadPersonId || companionPersonIds.some(personId => !personId)) {
      throw new Error("工作只能指派給目前有效的副主席或會員委員");
    }
    if (Number(assignment?.revision) !== Number(task.revision)) {
      throw Object.assign(new Error("待交接工作已在其他裝置更新，請重新整理"), { status: 409 });
    }
    return {
      taskId: task.id,
      expectedRevision: Number(task.revision),
      leadPersonId,
      companionPersonIds,
    };
  });
  try {
    await db("rpc/edge_reassign_handover_tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ p_assignments: payload, p_actor: context.personId }),
    });
  } catch (error) {
    const message = String((error as any)?.message || error);
    if (message.includes("TASK_CONFLICT")) throw Object.assign(new Error("待交接工作已在其他裝置更新，請重新整理"), { status: 409 });
    if (message.includes("HANDOVER_TASK_NOT_PENDING")) throw Object.assign(new Error("其中一筆工作已完成交接或不再有效，請重新整理"), { status: 409 });
    if (message.includes("HANDOVER_ASSIGNMENTS_CHANGED")) throw Object.assign(new Error("待交接清單已變更，請重新整理後一次確認全部指派"), { status: 409 });
    if (message.includes("HANDOVER_ASSIGNEE_INACTIVE")) throw Object.assign(new Error("指派名單已換屆或停用，請重新登入後再操作"), { status: 409 });
    if (message.includes("TASK_HISTORY_IMMUTABLE")) throw Object.assign(new Error("已結案歷史不可重新指派"), { status: 409 });
    throw error;
  }
}

async function tasksApi(request: Request, context: Context) {
  if (request.method === "GET") return taskResponse(context);
  if (request.method !== "POST") throw Object.assign(new Error("不支援的操作"), { status: 405 });
  const body = await requestBody(request);
  if (!["upsert", "import", "delete", "complete-record-only", "handover-reassign"].includes(body.action)) throw new Error("不支援的排程動作");
  if (body.action === "handover-reassign") {
    await reassignHandoverTasks(body.assignments, context);
    return taskResponse(context);
  }
  if (body.action === "complete-record-only") {
    await completeRecordOnlyTask(body.id, context);
    return taskResponse(context);
  }
  if (body.action === "delete") {
    leadership(context);
    const id = String(body.id || "").trim();
    if (!id) throw new Error("缺少要刪除的案件編號");
    const rows = await db(`tasks?source=eq.${TASK_SOURCE}&source_reference=eq.${encodeURIComponent(id)}&select=id,case_id,status,revision&limit=1`);
    const row = rows?.[0];
    if (row?.status === "completed") {
      throw Object.assign(new Error("已結案歷史不可刪除；如需補充請使用追加紀錄"), { status: 409 });
    }
    const files = row
      ? await db(`task_case_files?task_id=eq.${row.id}&select=bucket_id,object_path,documents`)
      : [];
    const deletionJobs = row
      ? await queueStorageDeletionJobs(id, row.id, renewalStorageObjects(files || []))
      : [];
    try {
      await db("rpc/edge_delete_task", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          p_source_reference: id,
          p_expected_revision: row ? Number(body.revision) : null,
        }),
      });
    } catch (error) {
      const queuedIds = (deletionJobs || []).map((job: any) => job.id).filter(Boolean);
      if (queuedIds.length) {
        await db(`storage_deletion_jobs?id=in.(${queuedIds.join(",")})`, { method: "DELETE" }).catch(() => undefined);
      }
      if (String((error as any)?.message).includes("TASK_CONFLICT")) {
        throw Object.assign(new Error("這項工作已在其他裝置更新，已重新載入最新資料，請確認後再刪除"), { status: 409 });
      }
      throw error;
    }
    const cleanup = await performStorageDeletionJobs(deletionJobs || []);
    return { ...(await taskResponse(context)), cleanup };
  }
  const tasks = Array.isArray(body.tasks) ? body.tasks : [];
  if (tasks.length > 250) throw Object.assign(new Error("單次排程同步不可超過 250 筆"), { status: 413 });
  if (["admin", "vp"].includes(context.role)) {
    const directory = await taskDirectory();
    for (const task of tasks) {
      try {
        await saveLeadershipTask(body.action === "import" ? { ...task, _legacyImport: true } : task, context, directory);
      } catch (error) {
        if (String((error as any)?.message).includes("TASK_DELETED")) {
          continue;
        }
        if (String((error as any)?.message).includes("TASK_CONFLICT")) {
          throw Object.assign(new Error("這項工作已在其他裝置更新，已重新載入最新資料，請重新操作"), { status: 409 });
        }
        if (String((error as any)?.message).includes("TASK_IDENTITY_IMMUTABLE")) {
          throw Object.assign(new Error("既有案件的會員與類型不可變更；請建立新案件"), { status: 409 });
        }
        if (String((error as any)?.message).includes("TASK_HISTORY_IMMUTABLE")) {
          throw Object.assign(new Error("已結案歷史不可修改；如需補充請使用追加紀錄"), { status: 409 });
        }
        if (String((error as any)?.message).includes("HANDOVER_TASK_PENDING")) {
          throw Object.assign(new Error("此工作正在換屆待指派，請先從集中交接清單完成指派"), { status: 409 });
        }
        throw error;
      }
    }
  } else {
    if (body.action !== "upsert") throw Object.assign(new Error("會員委員不能匯入或刪除排程"), { status: 403 });
    for (const task of tasks) await completeAssignedTask(task, context);
  }
  return taskResponse(context);
}

async function taskAccess(sourceReference: string, context: Context) {
  const rows = await db(`tasks?source=eq.${TASK_SOURCE}&source_reference=eq.${encodeURIComponent(sourceReference)}&select=id,case_id,member_id,title,source_reference,category,status,handover_pending,lead_person_id,revision,result_summary&limit=1`);
  const task = rows?.[0];
  if (!task) throw Object.assign(new Error("找不到指定案件"), { status: 404 });
  const assignments = await db(`task_assignments?task_id=eq.${task.id}&select=person_id`);
  const assigned = (assignments || []).some((item: any) => item.person_id === context.personId);
  const roster = context.role === "committee" ? await activeVotingRoster() : [];
  const management = globalThis.FulianCaseDomain.decisionManagement({
    type: task.category,
    member: task.title,
    lead: task.lead_person_id === context.personId ? context.name : "",
    handoverPending: task.handover_pending,
  }, context, {
    vpName: roster.find((item: any) => item.role === "vp")?.people?.display_name || "",
    committee: roster.filter((item: any) => item.role === "committee").map((item: any) => item.people?.display_name),
  });
  return { task, assigned, leadership: ["admin", "vp"].includes(context.role), canManageDecision: management.canManage };
}

function caseManagement(access: any, context: Context) {
  if (!access.canManageDecision) {
    throw Object.assign(new Error("只有未迴避的副主席、Admin 或本案代理主訪委員可操作此流程"), { status: 403 });
  }
}

async function ensureTaskCase(access: any, context: Context) {
  if (access.task.case_id) return access.task.case_id;
  if (!["renewal", "new", "industry"].includes(access.task.category)) {
    throw Object.assign(new Error("此案件類型不適用委員回饋與投票"), { status: 409 });
  }
  const caseId = await db("rpc/edge_ensure_task_case", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ p_task_id: access.task.id, p_actor: context.personId }),
  });
  access.task.case_id = String(caseId || "");
  if (!access.task.case_id) throw new Error("正式案件對照建立失敗");
  return access.task.case_id;
}

async function caseParticipationForCases(caseIds: string[]) {
  const ids = [...new Set(caseIds.filter(Boolean))];
  const result = new Map<string, any>();
  if (!ids.length) return result;
  const filter = `in.(${ids.join(",")})`;
  const [people, feedback, snapshots, voteCalls, feedbackCalls] = await Promise.all([
    db("people?select=id,display_name"),
    db(`case_feedback?case_id=${filter}&select=case_id,author_person_id,submitted_by_person_id,body,submitted_at,updated_at`),
    db(`vote_snapshots?case_id=${filter}&select=id,case_id,status,opened_at,deadline_at,closed_at,original_base,eligible_base,majority_threshold,result,approve_count,reject_count`),
    db(`case_vote_calls?case_id=${filter}&is_test=eq.false&select=id,case_id,status,environment,created_at,copied_at,replied_at,failed_at,deadline_at,error_message&order=created_at.desc`),
    db(`case_feedback_calls?case_id=${filter}&select=id,case_id,status,environment,created_at,copied_at,replied_at,failed_at,error_message&order=created_at.desc`),
  ]);
  const names = new Map((people || []).map((person: any) => [person.id, person.display_name]));
  const snapshotIds = (snapshots || []).map((snapshot: any) => snapshot.id);
  const snapshotFilter = snapshotIds.length ? `in.(${snapshotIds.join(",")})` : "";
  const [voters, votes] = snapshotIds.length
    ? await Promise.all([
      db(`vote_snapshot_voters?snapshot_id=${snapshotFilter}&select=snapshot_id,person_id,is_recused`),
      db(`votes?snapshot_id=${snapshotFilter}&select=snapshot_id,voter_person_id,choice,cast_at`),
    ])
    : [[], []];
  const snapshotByCase = new Map((snapshots || []).map((snapshot: any) => [snapshot.case_id, snapshot]));
  const voteCallByCase = new Map<string, any>();
  for (const call of voteCalls || []) {
    if (!voteCallByCase.has(call.case_id)) voteCallByCase.set(call.case_id, call);
  }
  const feedbackCallByCase = new Map<string, any>();
  for (const call of feedbackCalls || []) {
    if (!feedbackCallByCase.has(call.case_id)) feedbackCallByCase.set(call.case_id, call);
  }
  for (const caseId of ids) {
    const snapshot: any = snapshotByCase.get(caseId) || null;
    const snapshotVoters = snapshot
      ? (voters || []).filter((voter: any) => voter.snapshot_id === snapshot.id)
      : [];
    const snapshotVotes = snapshot
      ? (votes || []).filter((vote: any) => vote.snapshot_id === snapshot.id)
      : [];
    result.set(caseId, {
      feedback: Object.fromEntries((feedback || [])
        .filter((item: any) => item.case_id === caseId)
        .map((item: any) => [names.get(item.author_person_id), item.body])
        .filter(([name]: any) => Boolean(name))),
      feedbackMeta: Object.fromEntries((feedback || [])
        .filter((item: any) => item.case_id === caseId)
        .map((item: any) => {
          const authorName = names.get(item.author_person_id);
          const submittedBy = names.get(item.submitted_by_person_id) || authorName;
          return [authorName, {
            submittedBy,
            delegated: Boolean(item.submitted_by_person_id && item.submitted_by_person_id !== item.author_person_id),
            updatedAt: item.updated_at || item.submitted_at || "",
          }];
        })
        .filter(([name]: any) => Boolean(name))),
      voterSnapshot: snapshotVoters
        .filter((voter: any) => !voter.is_recused)
        .map((voter: any) => names.get(voter.person_id))
        .filter(Boolean),
      voterRoster: snapshotVoters
        .map((voter: any) => ({
          name: names.get(voter.person_id),
          isRecused: Boolean(voter.is_recused),
        }))
        .filter((voter: any) => Boolean(voter.name)),
      votes: Object.fromEntries(snapshotVotes
        .map((vote: any) => [names.get(vote.voter_person_id), vote.choice])
        .filter(([name]: any) => Boolean(name))),
      snapshot,
      voteCall: voteCallByCase.get(caseId) || null,
      feedbackCall: feedbackCallByCase.get(caseId) || null,
    });
  }
  return result;
}

function visibleCaseState(row: any, task: any, assigned: boolean, leadershipRole: boolean, participation: any = null, viewerName = "") {
  const decisionCase = ["renewal", "new", "industry"].includes(task.category);
  const recusedApplicant = decisionCase
    && Boolean(viewerName)
    && String(task.title || "").trim() === String(viewerName).trim();
  const storedWorkflow = row?.workflow || {};
  const fullWorkflow = {
    ...storedWorkflow,
    form: {
      ...(storedWorkflow.form || {}),
      caseType: task.category,
      applicant: task.title,
    },
  };
  const voterSnapshot = participation?.snapshot
    ? participation.voterSnapshot
    : (Array.isArray(fullWorkflow.voterSnapshot) ? fullWorkflow.voterSnapshot : []);
  const voterRoster = participation?.snapshot
    ? participation.voterRoster
    : (Array.isArray(fullWorkflow.voterRoster) ? fullWorkflow.voterRoster : voterSnapshot.map((name: string) => ({ name, isRecused: false })));
  const eligibleVoters = new Set(voterSnapshot);
  const fullVotes = Object.fromEntries(Object.entries({
    ...(fullWorkflow.votes || {}),
    ...(participation?.votes || {}),
  }).filter(([name, choice]) => eligibleVoters.has(name) && ["approve", "reject"].includes(String(choice))));
  const votedVoters = Object.keys(fullVotes);
  const approveCount = Object.values(fullVotes).filter(choice => choice === "approve").length;
  const rejectCount = Object.values(fullVotes).filter(choice => choice === "reject").length;
  const viewerVote = fullVotes[String(viewerName || "").trim()];
  const visibleVotes = leadershipRole
    ? fullVotes
    : viewerVote
      ? { [String(viewerName || "").trim()]: viewerVote }
      : {};
  const participationWorkflow = decisionCase
    ? {
      ...fullWorkflow,
      ...(participation?.voteCall ? {
        voteCallId: participation.voteCall.id,
        voteCallStatus: participation.voteCall.status,
        voteCallCreatedAt: participation.voteCall.copied_at || participation.voteCall.created_at || "",
        voteCallRepliedAt: participation.voteCall.replied_at || "",
        voteCallFailedAt: participation.voteCall.failed_at || "",
        voteCallError: participation.voteCall.error_message || "",
        voteCallDeadline: participation.voteCall.deadline_at || "",
        voteCallEnvironment: participation.voteCall.environment || "production",
      } : {}),
      ...(participation?.feedbackCall ? {
        feedbackCallId: participation.feedbackCall.id,
        feedbackCallStatus: participation.feedbackCall.status,
        feedbackCallCreatedAt: participation.feedbackCall.copied_at || participation.feedbackCall.created_at || "",
        feedbackCallRepliedAt: participation.feedbackCall.replied_at || "",
        feedbackCallFailedAt: participation.feedbackCall.failed_at || "",
        feedbackCallError: participation.feedbackCall.error_message || "",
        feedbackCallEnvironment: participation.feedbackCall.environment || "production",
        feedbackNotified: Boolean(fullWorkflow.feedbackNotified || participation.feedbackCall.status === "replied"),
      } : {}),
      feedback: recusedApplicant
        ? {}
        : { ...(fullWorkflow.feedback || {}), ...(participation?.feedback || {}) },
      feedbackMeta: recusedApplicant
        ? {}
        : { ...(fullWorkflow.feedbackMeta || {}), ...(participation?.feedbackMeta || {}) },
      voterSnapshot,
      voterRoster,
      votes: recusedApplicant
        ? {}
        : visibleVotes,
      votedVoters: recusedApplicant ? [] : votedVoters,
      voteTally: recusedApplicant
        ? { total: 0, approve: 0, reject: 0 }
        : { total: approveCount + rejectCount, approve: approveCount, reject: rejectCount },
    }
    : fullWorkflow;
  const workflow = leadershipRole || assigned || decisionCase
    ? participationWorkflow
    : {
      wordSaved: Boolean(participationWorkflow.wordSaved),
      closed: Boolean(participationWorkflow.closed),
      interviewCompletedAt: participationWorkflow.interviewCompletedAt || "",
    };
  return {
    taskId: task.source_reference,
    workflow,
    draft: leadershipRole || assigned ? (recusedApplicant?{...(row?.draft||{}),renewalAssessment:undefined,midtermAssessment:undefined}:row?.draft||{}) : null,
    revision: Number(row?.revision || 0),
    canReadFile: leadershipRole || assigned || decisionCase,
  };
}

async function saveCaseStateRecord(access: any, existing: any, workflow: any, draft: any, context: Context) {
  if (existing) {
    const saved = await db(`task_case_states?task_id=eq.${access.task.id}&revision=eq.${existing.revision}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({ workflow, draft, revision: Number(existing.revision) + 1, updated_by: context.personId }),
    });
    if (!saved?.length) throw Object.assign(new Error("案件已在其他裝置更新，請重新整理後再操作"), { status: 409 });
    return saved[0];
  }
  const saved = await db("task_case_states", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify({ task_id: access.task.id, workflow, draft, revision: 1, updated_by: context.personId }),
  });
  return saved[0];
}

async function caseStateResponse(access: any, row: any, context: Context) {
  let task = access.task;
  if (!task.case_id) {
    const taskRows = await db(`tasks?id=eq.${task.id}&select=id,case_id,member_id,title,source_reference,category&limit=1`);
    if (taskRows?.[0]) task = { ...task, ...taskRows[0] };
  }
  const participation = task.case_id
    ? (await caseParticipationForCases([task.case_id])).get(task.case_id)
    : null;
  return visibleCaseState(row, task, access.assigned, access.leadership, participation, context.name);
}

function normalizedDeadline(value: unknown) {
  const raw = String(value || "").trim();
  if (!raw) throw new Error("請先設定投票截止時間");
  const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(raw)
    ? `${raw}${raw.length === 16 ? ":00" : ""}+08:00`
    : raw;
  const deadline = new Date(normalized);
  if (!Number.isFinite(deadline.getTime())) throw new Error("投票截止時間格式不正確");
  if (deadline.getTime() <= Date.now()) throw new Error("投票期限已截止，請先更新截止時間");
  return deadline.toISOString();
}

async function activeVotingRoster() {
  const today = taipeiDay();
  return db(`committee_terms?status=eq.active&has_voting_right=eq.true&starts_on=lte.${today}&or=(ends_on.is.null,ends_on.gte.${today})&people.status=eq.active&select=id,person_id,role,people!inner(display_name,status)&order=created_at.asc`);
}

async function markCaseFeedbackNoticeSent(access: any, delivery: any, target: any, sentAt: string, context: Context) {
  await db("rpc/edge_mark_task_feedback_notice_sent", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      p_task_id: access.task.id,
      p_actor: context.personId,
      p_actor_auth_user_id: context.userId,
      p_delivery_id: delivery.id,
      p_target_name: target.display_name,
      p_sent_at: sentAt,
    }),
  });
  const latestRows = await db(`task_case_states?task_id=eq.${access.task.id}&select=*&limit=1`);
  return caseStateResponse(access, latestRows?.[0], context);
}

async function prepareCaseFeedbackCall(access: any, existing: any, context: Context, expectedRevision: number, requestedEnvironment: unknown) {
  caseManagement(access, context);
  if (!["renewal", "new", "industry"].includes(access.task.category)) {
    throw Object.assign(new Error("此案件類型不適用委員回饋呼喚"), { status: 409 });
  }
  const workflow = existing?.workflow || {};
  if (expectedRevision !== Number(existing?.revision || 0)) {
    throw Object.assign(new Error("案件已在其他裝置更新，請重新整理後再啟動回饋流程"), { status: 409 });
  }
  if (!existing || !workflow.wordSaved || workflow.closed) {
    throw Object.assign(new Error("請先保存訪談 Word，且案件必須尚未結案"), { status: 409 });
  }
  await ensureTaskCase(access, context);
  const feedbackEnvironment = String(requestedEnvironment || "production").trim();
  if (!["test", "production"].includes(feedbackEnvironment)) {
    throw Object.assign(new Error("回饋圖卡發布群組只能選擇測試群或正式群"), { status: 400 });
  }
  const environmentLabel = feedbackEnvironment === "test" ? "測試群" : "正式群";
  const [targetRows, roster] = await Promise.all([
    db(`line_group_targets?status=eq.active&route_key=eq.committee&oa_channel=eq.committee&purpose=eq.${feedbackEnvironment}&select=*&limit=1`),
    activeVotingRoster(),
  ]);
  const target = targetRows?.[0];
  if (!target) throw Object.assign(new Error(`尚未在設定頁指定會員委員會${environmentLabel}`), { status: 409 });
  if (!lineAccessToken(LINE_OA_CHANNELS.COMMITTEE)) {
    throw Object.assign(new Error("會員委員秘書Bot Channel Access Token 尚未設定"), { status: 503 });
  }
  const applicant = String(access.task.title || "").trim();
  const eligibleMembers = (roster || [])
    .filter((item: any) => ["vp", "committee"].includes(String(item.role || "")))
    .map((item: any) => String(item.people?.display_name || "").trim())
    .filter((name: string) => name && name !== applicant);
  const taskMeta = parseTaskJson(access.task.result_summary);
  const profession = String(taskMeta.profession || workflow.form?.profession || "").trim();
  const interviewDate = String(workflow.form?.interviewDate || "").trim();
  const leadInterviewer = String(workflow.form?.leadInterviewer || "").trim();
  const companionInterviewer = String(workflow.form?.companionInterviewer || "").trim() || "無";
  const token = randomPublicToken();
  const feedbackUrl = publicFeedbackUrl(token);
  const callText = buildFeedbackCallText({
    caseType: access.task.category,
    applicant,
    profession,
    interviewDate,
    leadInterviewer,
    companionInterviewer,
    eligibleMembers,
    feedbackUrl,
  });
  const [tokenHash, messageHash] = await Promise.all([
    sha256Text(token),
    sha256Text(feedbackCallFingerprintSource(callText)),
  ]);
  const callId = crypto.randomUUID();
  const copiedAt = new Date().toISOString();
  try {
    await db("rpc/edge_prepare_case_feedback_call", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        p_call_id: callId,
        p_task_id: access.task.id,
        p_actor: context.personId,
        p_actor_auth_user_id: context.userId,
        p_expected_revision: expectedRevision,
        p_group_target_id: target.id,
        p_token_sha256: tokenHash,
        p_message_sha256: messageHash,
        p_applicant: applicant,
        p_profession: profession,
        p_interview_date: interviewDate,
        p_lead_interviewer: leadInterviewer,
        p_companion_interviewer: companionInterviewer,
        p_copied_at: copiedAt,
      }),
    });
  } catch (error) {
    if (String((error as any)?.message).includes("CASE_CONFLICT")) {
      throw Object.assign(new Error("案件已在其他裝置更新，請重新整理後再啟動回饋流程"), { status: 409 });
    }
    throw error;
  }
  const latestRows = await db(`task_case_states?task_id=eq.${access.task.id}&select=*&limit=1`);
  const state = await caseStateResponse(access, latestRows?.[0], context);
  return {
    ...state,
    callText,
    feedbackUrl,
    message: `回饋呼喚已建立；請將完整文案貼到「${target.display_name}」，Bot 才會回覆免登入回饋圖卡`,
    lineTarget: publicLineTarget(target),
    feedbackEnvironment,
  };
}

async function sendCaseFeedbackNotice(access: any, existing: any, context: Context) {
  caseManagement(access, context);
  if (!["renewal", "new", "industry"].includes(access.task.category)) {
    throw Object.assign(new Error("此案件類型不適用委員回饋通知"), { status: 409 });
  }
  const workflow = existing?.workflow || {};
  if (!existing || !workflow.wordSaved || workflow.closed) {
    throw Object.assign(new Error("請先保存訪談 Word，且案件必須尚未結案"), { status: 409 });
  }
  await ensureTaskCase(access, context);
  const [targetRows, roster] = await Promise.all([
    db("line_group_targets?status=eq.active&route_key=eq.committee&oa_channel=eq.committee&purpose=eq.production&select=*&limit=1"),
    activeVotingRoster(),
  ]);
  const target = targetRows?.[0];
  if (!target) throw Object.assign(new Error("尚未將會員委員秘書Bot綁定至會員委員會 LINE 群"), { status: 409 });
  if (target.purpose !== "production") {
    throw Object.assign(new Error("會員委員會 LINE 群目前不是正式群，請先到系統設定重新指定"), { status: 409 });
  }
  const oaChannel = lineTargetChannel(target, "committee");
  if (!lineAccessToken(oaChannel)) throw Object.assign(new Error("會員委員秘書Bot Channel Access Token 尚未設定"), { status: 503 });
  const applicant = String(access.task.title || "").trim();
  const eligibleMembers = (roster || [])
    .filter((item: any) => ["vp", "committee"].includes(String(item.role || "")))
    .map((item: any) => String(item.people?.display_name || "").trim())
    .filter((name: string) => name && name !== applicant);
  const taskMeta = parseTaskJson(access.task.result_summary);
  const content = buildCaseFeedbackNoticeText({
    caseType: access.task.category,
    applicant,
    profession: taskMeta.profession || workflow.form?.profession || "",
    interviewDate: workflow.form?.interviewDate || "",
    leadInterviewer: workflow.form?.leadInterviewer || "",
    companionInterviewer: workflow.form?.companionInterviewer || "",
    eligibleMembers,
  });
  let lineMessage;
  try {
    lineMessage = buildLineMentionAllMessage(content);
  } catch (error) {
    throw Object.assign(error as Error, { status: 413 });
  }
  const messageHash = await sha256Text(caseFeedbackNoticeFingerprintSource(content));
  const prior = await findCaseFeedbackLineDelivery(access.task.id);
  if (workflow.feedbackNotified && prior?.status !== "sent") {
    throw Object.assign(new Error("本案已存在先前的委員回饋通知紀錄；為避免重複發送，請先確認案件歷程"), { status: 409 });
  }
  if (prior?.status === "sent") {
    const sentAt = prior.sent_at || new Date().toISOString();
    const state = await markCaseFeedbackNoticeSent(access, prior, target, sentAt, context);
    return {
      ...state,
      message: `委員回饋通知先前已送達「${target.display_name}」，系統已阻擋重複發送`,
      lineTarget: publicLineTarget(target),
      lineSentAt: sentAt,
      alreadySent: true,
    };
  }
  const { delivery } = await beginCaseFeedbackLineDelivery(access.task, target, messageHash, context);
  let response: Response;
  try {
    response = await lineRequest(oaChannel, "/v2/bot/message/push", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Line-Retry-Key": delivery.retry_key },
      body: JSON.stringify({ to: target.line_group_id, messages: [lineMessage] }),
    });
  } catch (error) {
    const message = String((error as Error)?.message || error).slice(0, 1000);
    await finishCaseFeedbackLineDelivery(delivery.id, { status: "failed", failed_at: new Date().toISOString(), error_code: "NETWORK", error_message: message });
    throw Object.assign(new Error(`LINE 平台連線失敗：${message}`), { status: 502 });
  }
  const payload = await response.json().catch(() => ({}));
  const acceptedRequestId = response.headers.get("x-line-accepted-request-id") || "";
  if (!response.ok && !(response.status === 409 && acceptedRequestId)) {
    const message = String(payload.message || `LINE HTTP ${response.status}`).slice(0, 1000);
    await finishCaseFeedbackLineDelivery(delivery.id, {
      status: "failed",
      failed_at: new Date().toISOString(),
      error_code: `HTTP_${response.status}`,
      error_message: message,
      line_request_id: response.headers.get("x-line-request-id") || null,
    });
    throw Object.assign(new Error(`LINE 委員回饋通知發送失敗：${message}`), { status: 502 });
  }
  const sentAt = new Date().toISOString();
  await finishCaseFeedbackLineDelivery(delivery.id, {
    status: "sent",
    sent_at: sentAt,
    failed_at: null,
    error_code: null,
    error_message: null,
    line_request_id: response.headers.get("x-line-request-id") || acceptedRequestId || null,
    line_message_id: payload?.sentMessages?.[0]?.id || null,
  });
  let state;
  try {
    state = await markCaseFeedbackNoticeSent(access, delivery, target, sentAt, context);
  } catch (error) {
    throw Object.assign(new Error(`LINE 已送達「${target.display_name}」，但案件剛由其他裝置更新；請重新整理確認，勿立即重送`), { status: 409, cause: error });
  }
  return {
    ...state,
    message: `委員回饋通知已由會員委員秘書Bot發送到「${target.display_name}」`,
    lineTarget: publicLineTarget(target),
    lineSentAt: sentAt,
    alreadySent: false,
  };
}

async function openVoteSnapshot(access: any, existing: any, workflow: any, context: Context, materializeLegacy = false) {
  if (!materializeLegacy) caseManagement(access, context);
  if (String(access.task.title || "").trim() === context.name) {
    throw Object.assign(new Error("申請者本人須迴避，不得開啟本案投票"), { status: 403 });
  }
  if (materializeLegacy && !existing?.workflow?.votingOpen) {
    throw Object.assign(new Error("投票尚未由副主席開啟"), { status: 409 });
  }
  const deadlineAt = normalizedDeadline(workflow?.form?.voteDeadline);
  try {
    await db("rpc/edge_open_task_vote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        p_task_id: access.task.id,
        p_actor: context.personId,
        p_actor_auth_user_id: context.userId,
        p_workflow: workflow,
        p_expected_revision: Number(existing?.revision || 0),
        p_deadline: deadlineAt,
      }),
    });
  } catch (error) {
    if (String((error as any)?.message).includes("CASE_CONFLICT")) {
      throw Object.assign(new Error("案件已在其他裝置更新，請重新整理後再操作"), { status: 409 });
    }
    throw error;
  }
  const taskRows = await db(`tasks?id=eq.${access.task.id}&select=case_id&limit=1`);
  const caseId = taskRows?.[0]?.case_id;
  const current = caseId ? await db(`vote_snapshots?case_id=eq.${caseId}&select=*&limit=1`) : [];
  if (!current?.[0]) throw new Error("投票資格快照建立失敗");
  return current[0];
}

async function markCaseVoteNoticeSent(access: any, delivery: any, snapshot: any, target: any, sentAt: string, context: Context) {
  await db("rpc/edge_mark_task_vote_notice_sent", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      p_task_id: access.task.id,
      p_actor: context.personId,
      p_actor_auth_user_id: context.userId,
      p_delivery_id: delivery.id,
      p_deadline: snapshot.deadline_at,
      p_target_name: target.display_name,
      p_sent_at: sentAt,
    }),
  });
  const latestRows = await db(`task_case_states?task_id=eq.${access.task.id}&select=*&limit=1`);
  return caseStateResponse(access, latestRows?.[0], context);
}

async function markCaseVoteNoticeCopied(access: any, existing: any, context: Context, expectedRevision: number) {
  caseManagement(access, context);
  if (!["renewal", "new", "industry"].includes(access.task.category)) {
    throw Object.assign(new Error("此案件類型不適用委員投票通知"), { status: 409 });
  }
  const workflow = existing?.workflow || {};
  if (expectedRevision !== Number(existing?.revision || 0)) {
    throw Object.assign(new Error("案件已在其他裝置更新，通知文字已複製，請重新整理後再按一次開放投票"), { status: 409 });
  }
  if (!workflow.votingOpen || workflow.closed) {
    throw Object.assign(new Error("投票尚未開啟或案件已結案"), { status: 409 });
  }
  if (!access.task.case_id) throw Object.assign(new Error("本案尚未建立正式投票資格快照"), { status: 409 });
  const snapshotRows = await db(
    `vote_snapshots?case_id=eq.${access.task.case_id}&status=eq.open&select=*&limit=1`,
  );
  const snapshot = snapshotRows?.[0];
  if (!snapshot) throw Object.assign(new Error("本案沒有進行中的正式投票快照"), { status: 409 });
  if (!snapshot.deadline_at || new Date(snapshot.deadline_at).getTime() <= Date.now()) {
    throw Object.assign(new Error("投票期限已截止，請先更新截止時間"), { status: 409 });
  }
  const copiedAt = new Date().toISOString();
  try {
    await db("rpc/edge_mark_task_vote_notice_copied", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        p_task_id: access.task.id,
        p_actor: context.personId,
        p_actor_auth_user_id: context.userId,
        p_expected_revision: expectedRevision,
        p_deadline: snapshot.deadline_at,
        p_copied_at: copiedAt,
      }),
    });
  } catch (error) {
    if (String((error as any)?.message).includes("CASE_CONFLICT")) {
      throw Object.assign(new Error("案件已在其他裝置更新，通知文字已複製，請重新整理後再按一次開放投票"), { status: 409 });
    }
    throw error;
  }
  const latestRows = await db(`task_case_states?task_id=eq.${access.task.id}&select=*&limit=1`);
  const state = await caseStateResponse(access, latestRows?.[0], context);
  return {
    ...state,
    message: "投票通知已複製，系統投票已開放；請將通知人工貼到會員委員會群",
  };
}

async function prepareCaseVoteCall(access: any, existing: any, context: Context, expectedRevision: number, requestedEnvironment: unknown) {
  caseManagement(access, context);
  if (!["renewal", "new", "industry"].includes(access.task.category)) {
    throw Object.assign(new Error("此案件類型不適用委員投票呼喚"), { status: 409 });
  }
  const workflow = existing?.workflow || {};
  if (expectedRevision !== Number(existing?.revision || 0)) {
    throw Object.assign(new Error("案件已在其他裝置更新，請重新整理後再啟動投票流程"), { status: 409 });
  }
  if (!workflow.votingOpen || workflow.closed || !access.task.case_id) {
    throw Object.assign(new Error("投票尚未開啟、案件已結案，或正式投票快照尚未建立"), { status: 409 });
  }
  const voteEnvironment = String(requestedEnvironment || "production").trim();
  if (!["test", "production"].includes(voteEnvironment)) {
    throw Object.assign(new Error("投票圖卡發布群組只能選擇測試群或正式群"), { status: 400 });
  }
  const environmentLabel = voteEnvironment === "test" ? "測試群" : "正式群";
  const [snapshotRows, targetRows] = await Promise.all([
    db(`vote_snapshots?case_id=eq.${access.task.case_id}&status=eq.open&select=*&limit=1`),
    db(`line_group_targets?status=eq.active&route_key=eq.committee&oa_channel=eq.committee&purpose=eq.${voteEnvironment}&select=*&limit=1`),
  ]);
  const snapshot = snapshotRows?.[0];
  const target = targetRows?.[0];
  if (!snapshot) throw Object.assign(new Error("本案沒有進行中的正式投票快照"), { status: 409 });
  if (!snapshot.deadline_at || new Date(snapshot.deadline_at).getTime() <= Date.now()) {
    throw Object.assign(new Error("投票期限已截止，請先更新截止時間"), { status: 409 });
  }
  if (!target) throw Object.assign(new Error(`尚未在設定頁指定會員委員會${environmentLabel}`), { status: 409 });
  if (!lineAccessToken(LINE_OA_CHANNELS.COMMITTEE)) {
    throw Object.assign(new Error("會員委員秘書Bot Channel Access Token 尚未設定"), { status: 503 });
  }
  const taskMeta = parseTaskJson(access.task.result_summary);
  const profession = String(taskMeta.profession || workflow.form?.profession || "").trim();
  if (!profession) throw Object.assign(new Error("案件專業別尚未填寫"), { status: 409 });
  const token = randomPublicToken();
  const ballotUrl = publicVoteUrl(token);
  const callText = buildVoteCallText({
    caseType: access.task.category,
    applicant: access.task.title,
    profession,
    deadlineAt: snapshot.deadline_at,
    ballotUrl,
  });
  const [tokenHash, messageHash] = await Promise.all([
    sha256Text(token),
    sha256Text(voteCallFingerprintSource(callText)),
  ]);
  const callId = crypto.randomUUID();
  const copiedAt = new Date().toISOString();
  try {
    await db("rpc/edge_prepare_case_vote_call", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        p_call_id: callId,
        p_task_id: access.task.id,
        p_actor: context.personId,
        p_actor_auth_user_id: context.userId,
        p_expected_revision: expectedRevision,
        p_snapshot_id: snapshot.id,
        p_group_target_id: target.id,
        p_token_sha256: tokenHash,
        p_message_sha256: messageHash,
        p_deadline: snapshot.deadline_at,
        p_applicant: access.task.title,
        p_profession: profession,
        p_copied_at: copiedAt,
      }),
    });
  } catch (error) {
    if (String((error as any)?.message).includes("CASE_CONFLICT")) {
      throw Object.assign(new Error("案件已在其他裝置更新，請重新整理後再啟動投票流程"), { status: 409 });
    }
    throw error;
  }
  const latestRows = await db(`task_case_states?task_id=eq.${access.task.id}&select=*&limit=1`);
  const state = await caseStateResponse(access, latestRows?.[0], context);
  return {
    ...state,
    callText,
    ballotUrl,
    message: `投票呼喚已建立；請將完整文案貼到「${target.display_name}」，Bot 才會回覆投票圖卡`,
    lineTarget: publicLineTarget(target),
    voteEnvironment,
  };
}

async function sendCaseVoteNotice(access: any, existing: any, context: Context) {
  caseManagement(access, context);
  if (!["renewal", "new", "industry"].includes(access.task.category)) {
    throw Object.assign(new Error("此案件類型不適用委員投票通知"), { status: 409 });
  }
  const workflow = existing?.workflow || {};
  if (!workflow.votingOpen || workflow.closed) {
    throw Object.assign(new Error("投票尚未開啟或案件已結案"), { status: 409 });
  }
  if (!access.task.case_id) throw Object.assign(new Error("本案尚未建立正式投票資格快照"), { status: 409 });
  const [snapshotRows, targetRows] = await Promise.all([
    db(`vote_snapshots?case_id=eq.${access.task.case_id}&status=eq.open&select=*&limit=1`),
    db("line_group_targets?status=eq.active&route_key=eq.committee&oa_channel=eq.committee&purpose=eq.production&select=*&limit=1"),
  ]);
  const snapshot = snapshotRows?.[0];
  const target = targetRows?.[0];
  if (!snapshot) throw Object.assign(new Error("本案沒有進行中的正式投票快照"), { status: 409 });
  if (!snapshot.deadline_at || new Date(snapshot.deadline_at).getTime() <= Date.now()) {
    throw Object.assign(new Error("投票期限已截止，請先更新截止時間"), { status: 409 });
  }
  if (!target) throw Object.assign(new Error("尚未將會員委員秘書Bot綁定至會員委員會 LINE 群"), { status: 409 });
  if (target.purpose !== "production") {
    throw Object.assign(new Error("會員委員會 LINE 群目前不是正式群，請先到系統設定重新指定"), { status: 409 });
  }
  const oaChannel = lineTargetChannel(target, "committee");
  if (!lineAccessToken(oaChannel)) throw Object.assign(new Error("會員委員秘書Bot Channel Access Token 尚未設定"), { status: 503 });
  const taskMeta = parseTaskJson(access.task.result_summary);
  const content = buildCaseVoteNoticeText({
    caseType: access.task.category,
    applicant: access.task.title,
    profession: taskMeta.profession || workflow.form?.profession || "",
    deadlineAt: snapshot.deadline_at,
  });
  let lineMessage;
  try {
    lineMessage = buildLineMentionAllMessage(content);
  } catch (error) {
    throw Object.assign(error as Error, { status: 413 });
  }
  const messageHash = await sha256Text(caseVoteNoticeFingerprintSource(content));
  const prior = await findCaseVoteLineDelivery(access.task, snapshot, target, messageHash);
  if (workflow.voteNoticeSent && prior?.status !== "sent") {
    throw Object.assign(new Error("本案已存在先前的委員通知紀錄；為避免重複發送，請先確認案件歷程"), { status: 409 });
  }
  if (prior?.status === "sent") {
    const sentAt = prior.sent_at || new Date().toISOString();
    const state = await markCaseVoteNoticeSent(access, prior, snapshot, target, sentAt, context);
    return {
      ...state,
      message: `投票通知先前已送達「${target.display_name}」，系統已阻擋重複發送`,
      lineTarget: publicLineTarget(target),
      lineSentAt: sentAt,
      alreadySent: true,
    };
  }
  const { delivery } = await beginCaseVoteLineDelivery(access.task, snapshot, target, messageHash, context);
  let response: Response;
  try {
    response = await lineRequest(oaChannel, "/v2/bot/message/push", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Line-Retry-Key": delivery.retry_key },
      body: JSON.stringify({ to: target.line_group_id, messages: [lineMessage] }),
    });
  } catch (error) {
    const message = String((error as Error)?.message || error).slice(0, 1000);
    await finishCaseVoteLineDelivery(delivery.id, { status: "failed", failed_at: new Date().toISOString(), error_code: "NETWORK", error_message: message });
    throw Object.assign(new Error(`LINE 平台連線失敗：${message}`), { status: 502 });
  }
  const payload = await response.json().catch(() => ({}));
  const acceptedRequestId = response.headers.get("x-line-accepted-request-id") || "";
  if (!response.ok && !(response.status === 409 && acceptedRequestId)) {
    const message = String(payload.message || `LINE HTTP ${response.status}`).slice(0, 1000);
    await finishCaseVoteLineDelivery(delivery.id, {
      status: "failed",
      failed_at: new Date().toISOString(),
      error_code: `HTTP_${response.status}`,
      error_message: message,
      line_request_id: response.headers.get("x-line-request-id") || null,
    });
    throw Object.assign(new Error(`LINE 投票通知發送失敗：${message}`), { status: 502 });
  }
  const sentAt = new Date().toISOString();
  await finishCaseVoteLineDelivery(delivery.id, {
    status: "sent",
    sent_at: sentAt,
    failed_at: null,
    error_code: null,
    error_message: null,
    line_request_id: response.headers.get("x-line-request-id") || acceptedRequestId || null,
    line_message_id: payload?.sentMessages?.[0]?.id || null,
  });
  let state;
  try {
    state = await markCaseVoteNoticeSent(access, delivery, snapshot, target, sentAt, context);
  } catch (error) {
    throw Object.assign(new Error(`LINE 已送達「${target.display_name}」，但案件剛由其他裝置更新；請重新整理確認，勿立即重送`), { status: 409, cause: error });
  }
  return {
    ...state,
    message: `投票通知已由會員委員秘書Bot發送到「${target.display_name}」`,
    lineTarget: publicLineTarget(target),
    lineSentAt: sentAt,
    alreadySent: false,
  };
}

async function caseResultAnnouncementPayload(access: any, existing: any, announcedAt: string) {
  const workflow = existing?.workflow || {};
  const form = workflow.form || {};
  const draft = existing?.draft || {};
  const taskMeta = parseTaskJson(access.task.result_summary);
  let officialMember: any = null;
  if (access.task.member_id) {
    const memberRows = await db(
      `members?id=eq.${access.task.member_id}&status=eq.active&people.status=eq.active&select=id,profession,people!inner(id,display_name,status)&limit=1`,
    );
    officialMember = memberRows?.[0] || null;
  }
  const base = {
    caseType: access.task.category,
    applicant: String(access.task.title || "").trim(),
    announcedAt,
  };
  if (access.task.category === "new") {
    const referrerName = String(form.referrerName || draft.referrerName || "").trim();
    if (!referrerName) throw Object.assign(new Error("請先從既有會員中選擇引薦人"), { status: 409 });
    if (referrerName === base.applicant) {
      throw Object.assign(new Error("新會員申請者不能同時作為自己的引薦人"), { status: 409 });
    }
    const referrerRows = await db(
      `members?status=eq.active&people.display_name=eq.${encodeURIComponent(referrerName)}&people.status=eq.active&select=id,profession,people!inner(id,display_name,status)&limit=2`,
    );
    const referrer = referrerRows?.[0];
    if (!referrer || referrerRows.length !== 1) {
      throw Object.assign(new Error("引薦人不在目前正式會員主檔，請重新選擇"), { status: 409 });
    }
    const profession = String(draft.profession || taskMeta.profession || form.profession || "").trim();
    return {
      input: { ...base, profession, referrerName: referrer.people.display_name },
      snapshot: {
        caseType: "new",
        applicant: base.applicant,
        profession,
        referrerMemberId: referrer.id,
        referrerPersonId: referrer.people.id,
        referrerName: referrer.people.display_name,
        announcedAt,
      },
    };
  }
  if (access.task.category === "renewal") {
    const profession = String(officialMember?.profession || taskMeta.profession || form.profession || "").trim();
    return {
      input: { ...base, profession },
      snapshot: { caseType: "renewal", applicant: base.applicant, profession, announcedAt },
    };
  }
  if (access.task.category === "industry") {
    const currentProfession = String(draft.currentProfession || officialMember?.profession || "").trim();
    const newProfession = String(draft.profession || form.newProfession || taskMeta.newProfession || "").trim();
    return {
      input: { ...base, currentProfession, newProfession },
      snapshot: { caseType: "industry", applicant: base.applicant, currentProfession, newProfession, announcedAt },
    };
  }
  throw Object.assign(new Error("此案件類型不適用正式結果公告"), { status: 409 });
}

async function markCaseResultAnnouncementSent(access: any, delivery: any, target: any, sentAt: string, context: Context) {
  await db("rpc/edge_mark_task_result_announcement_sent", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      p_task_id: access.task.id,
      p_actor: context.personId,
      p_actor_auth_user_id: context.userId,
      p_delivery_id: delivery.id,
      p_target_name: target.display_name,
      p_sent_at: sentAt,
    }),
  });
  const latestRows = await db(`task_case_states?task_id=eq.${access.task.id}&select=*&limit=1`);
  return caseStateResponse(access, latestRows?.[0], context);
}

async function sendCaseResultAnnouncement(access: any, existing: any, context: Context) {
  caseManagement(access, context);
  if (!["renewal", "new", "industry"].includes(access.task.category)) {
    throw Object.assign(new Error("此案件類型不適用正式結果公告"), { status: 409 });
  }
  const workflow = existing?.workflow || {};
  if (workflow.closed) throw Object.assign(new Error("案件已結案，不能補送正式公告"), { status: 409 });
  if (workflow.advisorStatus !== "confirmed") {
    throw Object.assign(new Error("董事顧問尚未確認同意，不能發布公告"), { status: 409 });
  }
  if (!access.task.case_id) throw Object.assign(new Error("本案尚未建立正式投票資格快照"), { status: 409 });
  const [snapshotRows, targetRows] = await Promise.all([
    db(`vote_snapshots?case_id=eq.${access.task.case_id}&select=*&limit=1`),
    db("line_group_targets?status=eq.active&route_key=eq.attendance&oa_channel=eq.vice_chair&purpose=eq.production&select=*&limit=1"),
  ]);
  const snapshot = snapshotRows?.[0];
  const target = targetRows?.[0];
  if (!snapshot) throw Object.assign(new Error("本案沒有正式投票快照"), { status: 409 });
  if (snapshot.result !== "approved") {
    throw Object.assign(new Error(snapshot.result === "rejected" ? "投票不通過的案件不發布公告群" : "本案尚未形成通過決議"), { status: 409 });
  }
  if (!target) throw Object.assign(new Error("尚未在後台指定正式公告群"), { status: 409 });
  const oaChannel = lineTargetChannel(target, "attendance");
  if (!lineAccessToken(oaChannel)) throw Object.assign(new Error("副主席秘書Bot Channel Access Token 尚未設定"), { status: 503 });

  const announcedAt = new Date().toISOString();
  const { input, snapshot: payloadSnapshot } = await caseResultAnnouncementPayload(access, existing, announcedAt);
  const lineMessage = buildCaseResultAnnouncementMessage(input);
  const announcementHash = await sha256Text(caseResultAnnouncementFingerprintSource(lineMessage.text));
  const prior = await findCaseResultLineDelivery(access.task.id);
  if (workflow.resultAnnouncementSent && prior?.status !== "sent") {
    throw Object.assign(new Error("本案已有正式公告紀錄；為避免重複發送，請先確認案件歷程"), { status: 409 });
  }
  if (prior?.status === "sent") {
    const sentAt = prior.sent_at || announcedAt;
    const state = await markCaseResultAnnouncementSent(access, prior, target, sentAt, context);
    return {
      ...state,
      message: `正式結果公告先前已送達「${target.display_name}」，系統已阻擋重複發送`,
      lineTarget: publicLineTarget(target),
      lineSentAt: sentAt,
      alreadySent: true,
    };
  }

  const { delivery } = await beginCaseResultLineDelivery(
    access.task,
    snapshot,
    target,
    announcementHash,
    payloadSnapshot,
    context,
  );
  let response: Response;
  try {
    response = await lineRequest(oaChannel, "/v2/bot/message/push", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Line-Retry-Key": delivery.retry_key },
      body: JSON.stringify({ to: target.line_group_id, messages: [lineMessage] }),
    });
  } catch (error) {
    const message = String((error as Error)?.message || error).slice(0, 1000);
    await finishCaseResultLineDelivery(delivery.id, { status: "failed", failed_at: new Date().toISOString(), error_code: "NETWORK", error_message: message });
    throw Object.assign(new Error(`LINE 平台連線失敗：${message}`), { status: 502 });
  }
  const payload = await response.json().catch(() => ({}));
  const acceptedRequestId = response.headers.get("x-line-accepted-request-id") || "";
  if (!response.ok && !(response.status === 409 && acceptedRequestId)) {
    const message = String(payload.message || `LINE HTTP ${response.status}`).slice(0, 1000);
    await finishCaseResultLineDelivery(delivery.id, {
      status: "failed",
      failed_at: new Date().toISOString(),
      error_code: `HTTP_${response.status}`,
      error_message: message,
      line_request_id: response.headers.get("x-line-request-id") || null,
    });
    throw Object.assign(new Error(`LINE 正式結果公告發送失敗：${message}`), { status: 502 });
  }
  const sentAt = new Date().toISOString();
  await finishCaseResultLineDelivery(delivery.id, {
    status: "sent",
    sent_at: sentAt,
    failed_at: null,
    error_code: null,
    error_message: null,
    line_request_id: response.headers.get("x-line-request-id") || acceptedRequestId || null,
    line_message_id: payload?.sentMessages?.[0]?.id || null,
  });
  let state;
  try {
    state = await markCaseResultAnnouncementSent(access, delivery, target, sentAt, context);
  } catch (error) {
    throw Object.assign(new Error(`LINE 已送達「${target.display_name}」，但案件剛由其他裝置更新；請重新整理確認，勿立即重送`), { status: 409, cause: error });
  }
  return {
    ...state,
    message: `正式結果公告已由 LINE OA 發送到「${target.display_name}」`,
    lineTarget: publicLineTarget(target),
    lineSentAt: sentAt,
    alreadySent: false,
  };
}

function caseWorkflowLogTime() {
  return new Date().toLocaleString("zh-TW", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

async function saveCaseResultAnnouncementCopy(access: any, existing: any, context: Context) {
  caseManagement(access, context);
  if (!["renewal", "new", "industry"].includes(access.task.category)) {
    throw Object.assign(new Error("此案件類型不適用正式結果公告"), { status: 409 });
  }
  const currentWorkflow = existing?.workflow || {};
  if (currentWorkflow.closed) {
    throw Object.assign(new Error("案件已結案，不能補登正式公告"), { status: 409 });
  }
  if (currentWorkflow.resultAnnouncementSent) {
    return {
      ...caseStateResponse(access, existing, context),
      message: "本案正式公告步驟先前已完成，可直接進行結案",
    };
  }
  if (currentWorkflow.advisorStatus !== "confirmed") {
    throw Object.assign(new Error("董事顧問尚未確認同意，不能登記人工公告"), { status: 409 });
  }
  if (!access.task.case_id) {
    throw Object.assign(new Error("本案尚未建立正式投票資格快照"), { status: 409 });
  }
  const snapshots = await db(`vote_snapshots?case_id=eq.${access.task.case_id}&select=result&limit=1`);
  const decision = snapshots?.[0]?.result || "pending";
  if (decision !== "approved") {
    throw Object.assign(new Error(decision === "rejected" ? "投票不通過的案件不發布公告群" : "本案尚未形成通過決議"), { status: 409 });
  }

  const recordedAt = new Date().toISOString();
  const { input } = await caseResultAnnouncementPayload(access, existing, recordedAt);
  buildCaseResultAnnouncementMessage(input);
  const workflow = {
    ...currentWorkflow,
    resultAnnouncementSent: true,
    resultAnnouncementSentAt: recordedAt,
    resultAnnouncementTargetName: "正式公告群（人工貼上）",
    resultAnnouncementDeliveryId: "",
    resultAnnouncementMethod: "manual-copy",
    resultAnnouncementRecordedBy: context.name,
    log: [{
      text: "正式公告文案已複製，依人工貼上流程登記完成",
      time: caseWorkflowLogTime(),
      done: true,
    }, ...(Array.isArray(currentWorkflow.log) ? currentWorkflow.log : [])].slice(0, 20),
  };
  try {
    await db("rpc/edge_save_case_state_as_user", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        p_task_id: access.task.id,
        p_actor: context.personId,
        p_actor_auth_user_id: context.userId,
        p_workflow: workflow,
        p_draft: existing?.draft || {},
        p_expected_revision: Number(existing?.revision || 0),
        p_vote_deadline: null,
      }),
    });
  } catch (error) {
    if (String((error as any)?.message).includes("CASE_CONFLICT")) {
      throw Object.assign(new Error("案件剛由其他裝置更新，公告文案已複製；請重新整理後再按一次複製公告文案"), { status: 409 });
    }
    throw error;
  }
  const latestRows = await db(`task_case_states?task_id=eq.${access.task.id}&select=*&limit=1`);
  return {
    ...caseStateResponse(access, latestRows?.[0], context),
    message: "公告文案已複製並登記由副主席人工貼至正式公告群，可進行結案",
  };
}

async function saveCaseLeadersSent(access: any, existing: any, context: Context, value: unknown) {
  caseManagement(access, context);
  if (!["renewal", "new", "industry"].includes(access.task.category)) {
    throw Object.assign(new Error("此案件為訪談紀錄，不適用三長群確認"), { status: 409 });
  }
  const currentWorkflow = existing?.workflow || {};
  if (currentWorkflow.closed) {
    throw Object.assign(new Error("案件已結案，無法修改三長群紀錄"), { status: 409 });
  }
  if (currentWorkflow.resultAnnouncementSent) {
    throw Object.assign(new Error("正式公告已發布，三長群紀錄已鎖定"), { status: 409 });
  }
  if (!access.task.case_id) {
    throw Object.assign(new Error("本案尚未建立正式投票資格快照"), { status: 409 });
  }
  const snapshots = await db(`vote_snapshots?case_id=eq.${access.task.case_id}&select=result&limit=1`);
  const decision = snapshots?.[0]?.result || "pending";
  if (!["approved", "rejected"].includes(decision)) {
    throw Object.assign(new Error("本案尚未形成正式投票決議，不能登記三長群步驟"), { status: 409 });
  }
  if (currentWorkflow.leadersSent) return caseStateResponse(access, existing, context);
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const completionMethod = String(input.method || "manual").trim() === "copy" ? "manual-copy" : "manual";
  const completedAt = new Date().toISOString();
  const logText = completionMethod === "manual-copy"
    ? "三長群文案已複製，依人工貼上流程登記完成"
    : "三長群步驟已由副主席直接登記完成";
  const workflow = {
    ...currentWorkflow,
    leadersSent: true,
    leadersCompletionMethod: completionMethod,
    leadersCompletedAt: completedAt,
    leadersCompletedBy: context.name,
    log: [{ text: logText, time: caseWorkflowLogTime(), done: true }, ...(Array.isArray(currentWorkflow.log) ? currentWorkflow.log : [])].slice(0, 20),
  };
  try {
    await db("rpc/edge_save_case_state_as_user", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        p_task_id: access.task.id,
        p_actor: context.personId,
        p_actor_auth_user_id: context.userId,
        p_workflow: workflow,
        p_draft: existing?.draft || {},
        p_expected_revision: Number(existing?.revision || 0),
        p_vote_deadline: null,
      }),
    });
  } catch (error) {
    if (String((error as any)?.message).includes("CASE_CONFLICT")) {
      throw Object.assign(new Error("案件剛由其他裝置更新，請重新整理後再確認三長群步驟"), { status: 409 });
    }
    throw error;
  }
  const latestRows = await db(`task_case_states?task_id=eq.${access.task.id}&select=*&limit=1`);
  return caseStateResponse(access, latestRows?.[0], context);
}

async function saveCaseAdvisorConfirmation(access: any, existing: any, context: Context, value: unknown) {
  caseManagement(access, context);
  if (!["renewal", "new", "industry"].includes(access.task.category)) {
    throw Object.assign(new Error("此案件為訪談紀錄，不適用董事顧問確認"), { status: 409 });
  }
  const currentWorkflow = existing?.workflow || {};
  if (currentWorkflow.closed) {
    throw Object.assign(new Error("案件已結案，無法修改董事顧問確認"), { status: 409 });
  }
  if (currentWorkflow.resultAnnouncementSent) {
    throw Object.assign(new Error("正式公告已發布，董事顧問確認已鎖定"), { status: 409 });
  }
  if (!currentWorkflow.leadersSent) {
    throw Object.assign(new Error("三長群步驟尚未保存，請先複製三長群文案或直接登記已完成"), { status: 409 });
  }
  if (!access.task.case_id) {
    throw Object.assign(new Error("本案尚未建立正式投票資格快照"), { status: 409 });
  }
  const snapshots = await db(`vote_snapshots?case_id=eq.${access.task.case_id}&select=result&limit=1`);
  const decision = snapshots?.[0]?.result || "pending";
  if (!["approved", "rejected"].includes(decision)) {
    throw Object.assign(new Error("本案尚未形成正式投票決議，不能登記董事顧問確認"), { status: 409 });
  }
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const advisorStatus = String(input.status || "").trim();
  if (!["pending", "confirmed", "returned"].includes(advisorStatus)) {
    throw new Error("董事顧問確認狀態不正確");
  }
  const advisorNote = String(input.note || "").trim().slice(0, 10000);
  if (
    currentWorkflow.advisorStatus === advisorStatus
    && String(currentWorkflow.advisorNote || "") === advisorNote
  ) {
    return caseStateResponse(access, existing, context);
  }
  const logText = advisorStatus === "confirmed"
    ? "董事顧問已同意會員委員會決議"
    : advisorStatus === "returned"
      ? "董事顧問退回補充資料"
      : "董事顧問確認仍待回覆";
  const workflow = {
    ...currentWorkflow,
    advisorStatus,
    advisorNote,
    log: [{ text: logText, time: caseWorkflowLogTime(), done: true }, ...(Array.isArray(currentWorkflow.log) ? currentWorkflow.log : [])].slice(0, 20),
  };
  try {
    await db("rpc/edge_save_case_state_as_user", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        p_task_id: access.task.id,
        p_actor: context.personId,
        p_actor_auth_user_id: context.userId,
        p_workflow: workflow,
        p_draft: existing?.draft || {},
        p_expected_revision: Number(existing?.revision || 0),
        p_vote_deadline: null,
      }),
    });
  } catch (error) {
    if (String((error as any)?.message).includes("CASE_CONFLICT")) {
      throw Object.assign(new Error("案件剛由其他裝置更新，請重新整理後再保存董顧確認"), { status: 409 });
    }
    throw error;
  }
  const latestRows = await db(`task_case_states?task_id=eq.${access.task.id}&select=*&limit=1`);
  return caseStateResponse(access, latestRows?.[0], context);
}

async function caseStatesApi(request: Request, context: Context) {
  if (request.method === "GET") {
    const [tasks, assignments, states] = await Promise.all([
      db(`tasks?source=eq.${TASK_SOURCE}&select=id,case_id,member_id,title,source_reference,category`),
      db("task_assignments?select=task_id,person_id"),
      db("task_case_states?select=task_id,workflow,draft,revision"),
    ]);
    const stateByTask = new Map((states || []).map((row: any) => [row.task_id, row]));
    const assignedIds = new Set((assignments || [])
      .filter((row: any) => row.person_id === context.personId)
      .map((row: any) => row.task_id));
    const leadershipRole = ["admin", "vp"].includes(context.role);
    const participation = await caseParticipationForCases((tasks || []).map((task: any) => task.case_id).filter(Boolean));
    return {
      states: (tasks || []).map((task: any) =>
        visibleCaseState(stateByTask.get(task.id), task, assignedIds.has(task.id), leadershipRole, participation.get(task.case_id), context.name)
      ),
    };
  }
  if (request.method !== "POST") throw Object.assign(new Error("不支援的操作"), { status: 405 });
  const body = await requestBody(request);
  const access = await taskAccess(String(body.taskId || ""), context);
  if (access.task.status === "completed") {
    throw Object.assign(new Error("已結案歷史不可修改；原主責、陪訪、回饋、投票與結案人均維持原紀錄"), { status: 409 });
  }
  if (access.task.handover_pending) {
    throw Object.assign(new Error("此案件正在換屆待指派，請先完成集中交接"), { status: 409 });
  }
  const rows = await db(`task_case_states?task_id=eq.${access.task.id}&select=*&limit=1`);
  const existing = rows?.[0] || null;
  const expectedRevision = Number(body.revision || 0);
  const currentWorkflow = existing?.workflow || {};
  const currentDraft = existing?.draft || {};
  const decisionCase = ["renewal", "new", "industry"].includes(access.task.category);
  const recordOnlyCase = ["midterm", "departure"].includes(access.task.category);
  if (decisionCase && String(access.task.title || "").trim() === context.name && body.kind !== "draft") {
    throw Object.assign(new Error("申請者本人須迴避，請由本案主訪委員代理流程"), { status: 403 });
  }
  const packSpec=globalThis.FulianCaseDomain.documentPackSpec(access.task.category);
  const renewalFiles=packSpec?(await db(`task_case_files?task_id=eq.${access.task.id}&select=*&limit=1`))?.[0]:null;
  const renewalGate=await renewalWorkflow({access,workflow:currentWorkflow,draft:currentDraft,files:renewalFiles,sha256Text});
  if(access.task.category==="renewal"&&renewalGate.renewalPackVersion===1&&!["draft","workflow","reset"].includes(body.kind)&&!renewalGate.wordSaved)throw Object.assign(new Error("請先保存會員訪談與委員會內部評估兩份文件，再進入回饋"),{status:409});


  if (["feedback-call-prepare", "feedback-notice", "vote-call-prepare", "vote-notice", "vote-notice-copy", "leaders-sent", "advisor-confirmation", "result-announcement", "result-announcement-copy", "feedback", "vote", "open-vote"].includes(body.kind) && !decisionCase) {
    throw Object.assign(new Error("此案件為訪談紀錄，不適用委員回饋、投票、董顧確認或結果公告"), { status: 409 });
  }

  if (body.kind === "feedback-notice") {
    return sendCaseFeedbackNotice(access, existing, context);
  }

  if (body.kind === "feedback-call-prepare") {
    return prepareCaseFeedbackCall(access, existing, context, expectedRevision, body.feedbackEnvironment);
  }

  if (body.kind === "vote-call-prepare") {
    return prepareCaseVoteCall(access, existing, context, expectedRevision, body.voteEnvironment);
  }

  if (body.kind === "vote-notice" || body.kind === "vote-notice-copy") {
    throw Object.assign(new Error("舊版投票通知已停用；請重新整理後使用「啟動投票流程並複製文案」"), { status: 410 });
  }

  if (body.kind === "result-announcement") {
    return sendCaseResultAnnouncement(access, existing, context);
  }

  if (body.kind === "result-announcement-copy") {
    return saveCaseResultAnnouncementCopy(access, existing, context);
  }

  if (body.kind === "leaders-sent") {
    return saveCaseLeadersSent(access, existing, context, body.value);
  }

  if (body.kind === "advisor-confirmation") {
    return saveCaseAdvisorConfirmation(access, existing, context, body.value);
  }

  if (body.kind === "feedback") {
    if (!["vp", "committee"].includes(context.role)) throw Object.assign(new Error("此身份不能提交委員回饋"), { status: 403 });
    const requestedAuthorName = String(body.authorName || "").trim();
    let authorPersonId = context.personId;
    let authorName = context.name;
    if (requestedAuthorName && requestedAuthorName !== context.name) {
      if (context.role !== "vp") {
        throw Object.assign(new Error("只有副主席可以代填會員委員回饋"), { status: 403 });
      }
      const roster = await activeVotingRoster();
      const target = (roster || []).find((item: any) =>
        item.role === "committee"
        && String(item.people?.display_name || "").trim() === requestedAuthorName
      );
      if (!target) throw Object.assign(new Error("只能代填現任會員委員的回饋"), { status: 403 });
      authorPersonId = target.person_id;
      authorName = String(target.people?.display_name || "").trim();
    }
    if (String(access.task.title || "").trim() === authorName) {
      throw Object.assign(new Error("申請者本人須迴避，不得提交本案回饋"), { status: 403 });
    }
    if (currentWorkflow.closed) throw Object.assign(new Error("案件已結案，無法修改回饋"), { status: 409 });
    const value = String(body.value || "").trim().slice(0, 10000);
    if (!value) throw new Error("請先填寫回饋內容");
    await db("rpc/edge_save_case_feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        p_task_id: access.task.id,
        p_actor: context.personId,
        p_body: value,
        p_author: authorPersonId,
      }),
    });
    const latestRows = await db(`task_case_states?task_id=eq.${access.task.id}&select=*&limit=1`);
    return caseStateResponse(access, latestRows?.[0] || existing, context);
  }

  if (body.kind === "vote") {
    if (!["vp", "committee"].includes(context.role)) throw Object.assign(new Error("此身份不能參與投票"), { status: 403 });
    if (currentWorkflow.closed) throw Object.assign(new Error("案件已結案，無法投票"), { status: 409 });
    const repliedCalls = access.task.case_id
      ? await db(`case_vote_calls?case_id=eq.${access.task.case_id}&is_test=eq.false&status=eq.replied&select=id&limit=1`)
      : [];
    if (!currentWorkflow.votingOpen || !(currentWorkflow.voteNoticeSent || currentWorkflow.voteNoticeCopiedAt || repliedCalls?.[0])) {
      throw Object.assign(new Error("投票尚未開放或尚未通知"), { status: 409 });
    }
    const choice = String(body.value || "");
    if (!["approve", "reject"].includes(choice)) throw new Error("投票選項不正確");
    let caseId = access.task.case_id;
    let snapshots = caseId ? await db(`vote_snapshots?case_id=eq.${caseId}&select=*&limit=1`) : [];
    if (!snapshots?.[0]) {
      await openVoteSnapshot(access, existing, currentWorkflow, context, true);
      const taskRows = await db(`tasks?id=eq.${access.task.id}&select=case_id&limit=1`);
      caseId = taskRows?.[0]?.case_id;
      snapshots = caseId ? await db(`vote_snapshots?case_id=eq.${caseId}&select=*&limit=1`) : [];
    }
    if (!snapshots?.[0]) throw new Error("本案尚未建立投票資格快照");
    await db("rpc/edge_cast_case_vote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        p_task_id: access.task.id,
        p_actor: context.personId,
        p_actor_auth_user_id: context.userId,
        p_choice: choice,
      }),
    });
    const latestRows = await db(`task_case_states?task_id=eq.${access.task.id}&select=*&limit=1`);
    return caseStateResponse(access, latestRows?.[0] || existing, context);
  }

  if (existing && expectedRevision !== Number(existing.revision)) {
    throw Object.assign(new Error("案件已在其他裝置更新，請重新整理後再操作"), { status: 409 });
  }
  let workflow = currentWorkflow;
  let draft = currentDraft;
  let voteDeadlineUpdate = "";

  if (body.kind === "open-vote") {
    const proposed = { ...currentWorkflow, form: { ...(currentWorkflow.form || {}), ...(body.value?.form || {}), caseType: access.task.category, applicant: access.task.title } };
    proposed.voteNoticeSent = false;
    delete proposed.voteNoticeSentAt;
    delete proposed.voteNoticeTargetName;
    delete proposed.voteNoticeDeliveryId;
    delete proposed.voteNoticeCopiedAt;
    delete proposed.voteNoticeCopiedBy;
    delete proposed.voteNoticeCopiedDeadline;
    delete proposed.voteCallId;
    delete proposed.voteCallStatus;
    delete proposed.voteCallCreatedAt;
    delete proposed.voteCallRepliedAt;
    delete proposed.voteCallFailedAt;
    delete proposed.voteCallError;
    delete proposed.voteCallDeadline;
    delete proposed.voteCallTargetName;
    delete proposed.voteCallEnvironment;
    await openVoteSnapshot(access, existing, proposed, context);
    const latestRows = await db(`task_case_states?task_id=eq.${access.task.id}&select=*&limit=1`);
    return caseStateResponse(access, latestRows?.[0], context);
  } else if (body.kind === "reset") {
    leadership(context);
    if (currentWorkflow.resultAnnouncementSent) {
      throw Object.assign(new Error("正式公告已發布，案件只能結案，不能重設"), { status: 409 });
    }
    try {
      await db("rpc/edge_reset_task_case_as_user", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          p_task_id: access.task.id,
          p_actor: context.personId,
          p_actor_auth_user_id: context.userId,
          p_expected_revision: expectedRevision,
        }),
      });
    } catch (error) {
      if (String((error as any)?.message).includes("CASE_CONFLICT")) {
        throw Object.assign(new Error("案件已在其他裝置更新，請重新整理後再操作"), { status: 409 });
      }
      throw error;
    }
    const latestRows = await db(`task_case_states?task_id=eq.${access.task.id}&select=*&limit=1`);
    return caseStateResponse(access, latestRows?.[0], context);
  } else if (body.kind === "draft") {
    if (!access.leadership && !access.assigned) {
      throw Object.assign(new Error("只有副主席或本案受指派人員可以保存訪談草稿"), { status: 403 });
    }
    draft = body.value && typeof body.value === "object" ? body.value : {};
    if(packSpec&&(renewalGate[packSpec.versionKey]===1||draft[packSpec.versionKey]===1)){
      draft={...draft,[packSpec.versionKey]:1,[packSpec.assessmentKey]:Object.hasOwn(draft,packSpec.assessmentKey)?draft[packSpec.assessmentKey]:currentDraft[packSpec.assessmentKey]};
      const assessmentChanged=renewalFingerprintSource(packSpec.assessmentKind,draft)!==renewalFingerprintSource(packSpec.assessmentKind,currentDraft);
      if(assessmentChanged&&!canReadRenewalAssessment(access,context))throw Object.assign(new Error("申請人本人不得填寫內部評估"),{status:403});
      if(assessmentChanged&&!renewalGate[packSpec.interviewSavedKey])throw Object.assign(new Error("請先保存會員訪談再填寫內部評估"),{status:409});
      const changed=assessmentChanged||renewalFingerprintSource(packSpec.interviewKind,draft)!==renewalFingerprintSource(packSpec.interviewKind,currentDraft);
      if(changed&&(currentWorkflow.feedbackCallId||currentWorkflow.feedbackNotified||globalThis.FulianCaseDomain.hasFeedback(currentWorkflow)||currentWorkflow.votingOpen))throw Object.assign(new Error("已進入回饋或投票的續約填答不可覆寫"),{status:409});
    }
  } else if (body.kind === "workflow") {
    const proposed = body.value && typeof body.value === "object" ? body.value : {};
    if (access.canManageDecision || (access.leadership && !decisionCase)) {
      if (
        (Object.prototype.hasOwnProperty.call(proposed, "leadersSent")
          && Boolean(proposed.leadersSent) !== Boolean(currentWorkflow.leadersSent))
        || (Object.prototype.hasOwnProperty.call(proposed, "advisorStatus")
          && proposed.advisorStatus !== (currentWorkflow.advisorStatus || "pending"))
        || (Object.prototype.hasOwnProperty.call(proposed, "advisorNote")
          && String(proposed.advisorNote || "") !== String(currentWorkflow.advisorNote || ""))
      ) {
        throw Object.assign(new Error("三長群與董事顧問確認須由新版案件頁獨立保存，請重新整理頁面後再試"), { status: 409 });
      }
      const deadlineChanged = Boolean(
        currentWorkflow.votingOpen
        && proposed.form?.voteDeadline
        && proposed.form.voteDeadline !== currentWorkflow.form?.voteDeadline
      );
      workflow = {
        ...proposed,
        form: {
          ...(proposed.form || {}),
          caseType: access.task.category,
          applicant: access.task.title,
        },
        feedback: currentWorkflow.feedback || {},
        votes: currentWorkflow.votes || {},
        voterSnapshot: currentWorkflow.voterSnapshot || [],
      };
      if (!currentWorkflow.voteNoticeSent || deadlineChanged) {
        workflow.voteNoticeSent = false;
        delete workflow.voteNoticeSentAt;
        delete workflow.voteNoticeTargetName;
        delete workflow.voteNoticeDeliveryId;
      } else {
        workflow.voteNoticeSent = true;
        workflow.voteNoticeSentAt = currentWorkflow.voteNoticeSentAt || "";
        workflow.voteNoticeTargetName = currentWorkflow.voteNoticeTargetName || "";
        workflow.voteNoticeDeliveryId = currentWorkflow.voteNoticeDeliveryId || "";
      }
      if (!currentWorkflow.voteNoticeCopiedAt || deadlineChanged) {
        delete workflow.voteNoticeCopiedAt;
        delete workflow.voteNoticeCopiedBy;
        delete workflow.voteNoticeCopiedDeadline;
      } else {
        workflow.voteNoticeCopiedAt = currentWorkflow.voteNoticeCopiedAt;
        workflow.voteNoticeCopiedBy = currentWorkflow.voteNoticeCopiedBy || "";
        workflow.voteNoticeCopiedDeadline = currentWorkflow.voteNoticeCopiedDeadline || "";
      }
      if (!currentWorkflow.voteCallId || deadlineChanged) {
        delete workflow.voteCallId;
        delete workflow.voteCallStatus;
        delete workflow.voteCallCreatedAt;
        delete workflow.voteCallRepliedAt;
        delete workflow.voteCallFailedAt;
        delete workflow.voteCallError;
        delete workflow.voteCallDeadline;
        delete workflow.voteCallTargetName;
        delete workflow.voteCallEnvironment;
      } else {
        workflow.voteCallId = currentWorkflow.voteCallId;
        workflow.voteCallStatus = currentWorkflow.voteCallStatus || "awaiting_reply";
        workflow.voteCallCreatedAt = currentWorkflow.voteCallCreatedAt || "";
        workflow.voteCallRepliedAt = currentWorkflow.voteCallRepliedAt || "";
        workflow.voteCallFailedAt = currentWorkflow.voteCallFailedAt || "";
        workflow.voteCallError = currentWorkflow.voteCallError || "";
        workflow.voteCallDeadline = currentWorkflow.voteCallDeadline || "";
        workflow.voteCallTargetName = currentWorkflow.voteCallTargetName || "";
        workflow.voteCallEnvironment = currentWorkflow.voteCallEnvironment || "production";
      }
      if (currentWorkflow.resultAnnouncementSent) {
        workflow.resultAnnouncementSent = true;
        workflow.resultAnnouncementSentAt = currentWorkflow.resultAnnouncementSentAt || "";
        workflow.resultAnnouncementTargetName = currentWorkflow.resultAnnouncementTargetName || "";
        workflow.resultAnnouncementDeliveryId = currentWorkflow.resultAnnouncementDeliveryId || "";
        workflow.resultAnnouncementMethod = currentWorkflow.resultAnnouncementMethod || "line-oa";
        workflow.resultAnnouncementRecordedBy = currentWorkflow.resultAnnouncementRecordedBy || "";
        workflow.advisorStatus = currentWorkflow.advisorStatus || "confirmed";
        workflow.advisorNote = currentWorkflow.advisorNote || "";
        workflow.form.referrerName = currentWorkflow.form?.referrerName || workflow.form.referrerName || "";
      } else {
        workflow.resultAnnouncementSent = false;
        delete workflow.resultAnnouncementSentAt;
        delete workflow.resultAnnouncementTargetName;
        delete workflow.resultAnnouncementDeliveryId;
        delete workflow.resultAnnouncementMethod;
        delete workflow.resultAnnouncementRecordedBy;
      }
      workflow.advisorStatus = currentWorkflow.advisorStatus || "pending";
      workflow.advisorNote = currentWorkflow.advisorNote || "";
      workflow.leadersSent = Boolean(currentWorkflow.leadersSent);
      workflow.leadersCompletionMethod = currentWorkflow.leadersCompletionMethod || "";
      workflow.leadersCompletedAt = currentWorkflow.leadersCompletedAt || "";
      workflow.leadersCompletedBy = currentWorkflow.leadersCompletedBy || "";
      if (deadlineChanged) {
        voteDeadlineUpdate = normalizedDeadline(proposed.form.voteDeadline);
      }
    } else {
      if (access.assigned) {
        const protectedKeys = new Set([
          "votingOpen", "voteNoticeSent", "voteNoticeCopiedAt", "voteNoticeCopiedBy",
          "voteNoticeCopiedDeadline", "voteCallId", "voteCallStatus",
          "voteCallCreatedAt", "voteCallRepliedAt", "voteCallFailedAt",
          "voteCallError", "voteCallDeadline", "voteCallTargetName", "voteCallEnvironment",
          "voterSnapshot", "leadersSent", "leadersCompletionMethod",
          "leadersCompletedAt", "leadersCompletedBy",
          "advisorStatus", "advisorNote", "resultAnnouncementSent",
          "resultAnnouncementSentAt", "resultAnnouncementTargetName",
          "resultAnnouncementDeliveryId", "resultAnnouncementMethod",
          "resultAnnouncementRecordedBy", "closed",
        ]);
        workflow = { ...workflow };
        for (const [key, value] of Object.entries(proposed)) {
          if (!protectedKeys.has(key) && !["feedback", "votes"].includes(key)) workflow[key] = value;
        }
        workflow.form = {
          ...(workflow.form || {}),
          caseType: access.task.category,
          applicant: access.task.title,
        };
        if (recordOnlyCase && proposed.wordSaved) workflow.closed = true;
      }
    }
  } else {
    throw new Error("不支援的案件同步類型");
  }

  if(packSpec){
    const authoritative=await renewalWorkflow({access,workflow:{...workflow,...(renewalGate[packSpec.versionKey]===1?{[packSpec.versionKey]:1}:{})},draft,files:renewalFiles,sha256Text});
    if(renewalGate[packSpec.versionKey]===1||draft[packSpec.versionKey]===1)workflow=authoritative;
  }

  if (body.kind === "workflow" && workflow.closed) {
    if (recordOnlyCase) {
      if (!workflow.wordSaved) {
        throw Object.assign(new Error("訪談 Word 尚未成功保存，不能結案"), { status: 409 });
      }
    } else {
      if (!decisionCase) throw Object.assign(new Error("此案件類型不能由案件流程結案"), { status: 409 });
      caseManagement(access, context);
      if (workflow.advisorStatus !== "confirmed") {
        throw Object.assign(new Error("董事顧問尚未確認同意，不能結案"), { status: 409 });
      }
      const snapshots = access.task.case_id
        ? await db(`vote_snapshots?case_id=eq.${access.task.case_id}&select=result&limit=1`)
        : [];
      const result = snapshots?.[0]?.result || "pending";
      if (!["approved", "rejected"].includes(result)) {
        throw Object.assign(new Error("本案尚未形成正式投票決議，不能結案"), { status: 409 });
      }
      if (result === "approved" && !currentWorkflow.resultAnnouncementSent) {
        throw Object.assign(new Error("通過案件尚未成功發布公告群，不能結案"), { status: 409 });
      }
    }
  }

  try {
    await db("rpc/edge_save_case_state_as_user", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        p_task_id: access.task.id,
        p_actor: context.personId,
        p_actor_auth_user_id: context.userId,
        p_workflow: workflow,
        p_draft: draft,
        p_expected_revision: expectedRevision,
        p_vote_deadline: voteDeadlineUpdate || null,
      }),
    });
  } catch (error) {
    if (String((error as any)?.message).includes("CASE_CONFLICT")) {
      throw Object.assign(new Error("案件已在其他裝置更新，請重新整理後再操作"), { status: 409 });
    }
    throw error;
  }
  const latestRows = await db(`task_case_states?task_id=eq.${access.task.id}&select=*&limit=1`);
  return caseStateResponse(access, latestRows?.[0], context);
}

function encodeBase64(value: Uint8Array) {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < value.length; index += chunk) {
    binary += String.fromCharCode(...value.subarray(index, index + chunk));
  }
  return btoa(binary);
}

async function taskFileApi(request: Request, url: URL, context: Context) {
  const body = request.method === "POST" ? await requestBody(request) : {};
  const taskId = String(url.searchParams.get("task") || body.taskId || "");
  const access = await taskAccess(taskId, context);
  const decisionCase = ["renewal", "new", "industry"].includes(access.task.category);
  const canRead = access.leadership || access.assigned || decisionCase;
  if (!canRead) throw Object.assign(new Error("你沒有權限讀取此案件附件"), { status: 403 });
  if (request.method === "GET") {
    const rows = await db(`task_case_files?task_id=eq.${access.task.id}&select=*&limit=1`);
    let file = rows?.[0];
    const documentKind=url.searchParams.get("document")||"";
    if(documentKind){
      if(!DOCUMENT_KINDS.includes(documentKind)||!documentKind.startsWith(access.task.category+"-"))throw Object.assign(new Error("文件類型不正確"),{status:400});
      if(documentKind.endsWith("-assessment")&&!canReadRenewalAssessment(access,context))throw Object.assign(new Error("只有副主席或本案訪談委員可以讀取內部評估"),{status:403});
      const part=file?.documents?.[documentKind];
      file=part?{...part,original_filename:part.name}:null;
    }
    if (!file) throw Object.assign(new Error("此案件尚未保存 Word"), { status: 404 });
    const response = await serviceFetch(`/storage/v1/object/authenticated/case-files/${file.object_path}`);
    return {
      name: file.original_filename,
      type: file.content_type,
      size: file.size_bytes,
      base64: encodeBase64(new Uint8Array(await response.arrayBuffer())),
    };
  }
  if (request.method !== "POST") throw Object.assign(new Error("不支援的操作"), { status: 405 });
  if (!access.leadership && !access.assigned) {
    throw Object.assign(new Error("只有副主席或本案受指派人員可以保存附件"), { status: 403 });
  }
  if (access.task.status === "completed") {
    throw Object.assign(new Error("案件已結案，正式 Word 只能下載，不能覆寫"), { status: 409 });
  }
  if (access.task.handover_pending) {
    throw Object.assign(new Error("此案件正在換屆待指派，請先完成集中交接"), { status: 409 });
  }
  const filename = String(body.filename || "interview.docx").trim().slice(0, 240);
  const contentType = String(body.type || "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  if (contentType !== "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    throw Object.assign(new Error("訪談附件目前只接受 Word .docx"), { status: 415 });
  }
  const bytes = decodeBase64(String(body.base64 || ""));
  if (!bytes.length || bytes.length > 25 * 1024 * 1024) throw Object.assign(new Error("Word 檔案大小無效"), { status: 413 });
  const fileRows=await db(`task_case_files?task_id=eq.${access.task.id}&select=*&limit=1`);
  const stateRows=await db(`task_case_states?task_id=eq.${access.task.id}&select=*&limit=1`);
  if(body.documentKind)return saveRenewalDocument({access,context,body,bytes,existing:fileRows?.[0],state:stateRows?.[0]});
  if(globalThis.FulianCaseDomain.documentPackRequired(access.task,stateRows?.[0]?.workflow,stateRows?.[0]?.draft))throw Object.assign(new Error("新版訪談須由訪談及內部評估兩頁分別保存文件"),{status:409});
  const objectPath = `${access.task.id}/interview.docx`;
  await serviceFetch(`/storage/v1/object/case-files/${objectPath}`, {
    method: "POST",
    headers: { "Content-Type": contentType, "x-upsert": "true" },
    body: bytes,
  });
  await db("task_case_files?on_conflict=task_id", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      task_id: access.task.id,
      bucket_id: "case-files",
      object_path: objectPath,
      original_filename: filename,
      content_type: contentType,
      size_bytes: bytes.length,
      uploaded_by: context.personId,
    }),
  });
  return { message: "Word 已保存至 Supabase Private Storage", name: filename, size: bytes.length };
}

async function companyApi(url: URL) {
  const taxId = (url.searchParams.get("taxId") || "").replace(/\D/g, "");
  if (!/^\d{8}$/.test(taxId)) throw new Error("統編必須為 8 碼數字");
  const endpoint = new URL("https://data.gcis.nat.gov.tw/od/data/api/5F64D864-61CB-4D0D-8AD9-492047CC1EA6");
  endpoint.searchParams.set("$format", "json");
  endpoint.searchParams.set("$filter", `Business_Accounting_NO eq ${taxId}`);
  const response = await fetch(endpoint, { headers: { accept: "application/json", "user-agent": "Fulian-Membership-Committee/1.0" } });
  if (!response.ok) throw Object.assign(new Error(`官方公司資料暫時無法查詢：HTTP ${response.status}`), { status: 502 });
  const rows = await response.json();
  const company = rows?.[0];
  if (!company) throw Object.assign(new Error("查無公司登記資料；若為商號或行號請手動填寫"), { status: 404 });
  const digits = String(company.Company_Setup_Date || "").replace(/\D/g, "");
  const setupDate = digits.length === 7 ? `${Number(digits.slice(0, 3)) + 1911}-${digits.slice(3, 5)}-${digits.slice(5, 7)}` : "";
  return { found: true, name: company.Company_Name || "", capital: company.Capital_Stock_Amount || "", setupDate, status: company.Company_Status_Desc || "", source: "經濟部商業發展署商工行政資料開放平臺" };
}

async function testResetApi(request: Request, context: Context) {
  if (context.role !== "admin") {
    throw Object.assign(new Error("只有系統開發人員 Admin 可以清除測試資料"), { status: 403 });
  }
  const origin = request.headers.get("origin") || "";
  const localOrigin = origin === "http://127.0.0.1:4173" || origin === "http://localhost:4173";
  if (!localOrigin || Deno.env.get("ALLOW_DESTRUCTIVE_TEST_RESET") !== "true") {
    throw Object.assign(new Error("正式環境已停用測試資料重置"), { status: 403 });
  }
  const [meetings, tasks, files, protectedRegistrations] = await Promise.all([
    db("committee_meetings?select=id"),
    db(`tasks?source=eq.${TASK_SOURCE}&select=id,source_reference,revision`),
    db("task_case_files?select=task_id,bucket_id,object_path,documents"),
    db("provisional_members?status=in.(pending_palms,promoted)&select=source_task_id"),
  ]);
  const protectedTaskIds = new Set((protectedRegistrations || []).map((row: any) => row.source_task_id));
  const resettableTasks = (tasks || []).filter((task: any) => !protectedTaskIds.has(task.id));
  const resettableTaskIds = new Set(resettableTasks.map((task: any) => task.id));
  const resettableFiles = (files || []).filter((file: any) => resettableTaskIds.has(file.task_id));
  if (request.method === "GET") return {
    meetings: meetings.length,
    tasks: resettableTasks.length,
    files: resettableFiles.length,
    protectedNewMemberCases: protectedTaskIds.size,
  };
  if (request.method !== "POST") throw Object.assign(new Error("不支援的操作"), { status: 405 });
  const body = await requestBody(request);
  if (body.confirmation !== "RESET_FULIAN_TEST_DATA") throw new Error("缺少測試資料清除確認");
  await db("committee_meetings?id=not.is.null", { method: "DELETE" });
  await db("case_vote_calls?is_test=eq.true", { method: "DELETE" });
  const deletionJobs = [];
  for (const task of resettableTasks) {
    const taskFiles = resettableFiles.filter((file: any) => file.task_id === task.id);
    const queued = await queueStorageDeletionJobs(task.source_reference, task.id, renewalStorageObjects(taskFiles));
    try {
      await db("rpc/edge_delete_task", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          p_source_reference: task.source_reference,
          p_expected_revision: Number(task.revision),
        }),
      });
      deletionJobs.push(...(queued || []));
    } catch (error) {
      const queuedIds = (queued || []).map((job: any) => job.id).filter(Boolean);
      if (queuedIds.length) await db(`storage_deletion_jobs?id=in.(${queuedIds.join(",")})`, { method: "DELETE" }).catch(() => undefined);
      throw error;
    }
  }
  const cleanup = await performStorageDeletionJobs(deletionJobs);
  const failedCleanup = cleanup.filter((item: any) => item.status === "failed").length;
  return {
    meetings: meetings.length,
    tasks: resettableTasks.length,
    files: resettableFiles.length,
    protectedNewMemberCases: protectedTaskIds.size,
    cleanup,
    message: failedCleanup
      ? `測試資料已清除；另有 ${failedCleanup} 個附件清理失敗，系統已留下待處理紀錄`
      : "Supabase 月會、案件、草稿與附件測試資料已清除",
  };
}

const COMMITTEE_BOARD_KIND = "committee-board";
const COMMITTEE_BOARD_LIMIT = 200;
const BOARD_CLIENT_REFERENCE = /^notice-[0-9]{10,16}-[a-z0-9-]{4,64}$/;
const UUID_REFERENCE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type AccountabilityTotals = { late: number; proxy: number; absence: number };

function accountabilityTotals(value: any = {}): AccountabilityTotals {
  return {
    late: Math.max(0, Number(value.late) || 0),
    proxy: Math.max(0, Number(value.proxy) || 0),
    absence: Math.max(0, Number(value.absence) || 0),
  };
}

function addAccountabilityTotals(base: AccountabilityTotals, addition: any): AccountabilityTotals {
  const next = accountabilityTotals(addition);
  return {
    late: base.late + next.late,
    proxy: base.proxy + next.proxy,
    absence: base.absence + next.absence,
  };
}

function highestReachedAccountabilityRules(totals: AccountabilityTotals) {
  return ["absence", "proxy"].map((reason) => {
    const current = accountabilityEmailDomain.countFor(reason, totals);
    const reached = accountabilityEmailDomain.thresholds(reason).filter((value: number) => value <= current);
    return reached.length ? accountabilityEmailDomain.ruleFor(reason, reached[reached.length - 1]) : null;
  }).filter(Boolean);
}

function accountabilityPerson(row: any) {
  const person = Array.isArray(row?.people) ? row.people[0] : row?.people;
  return person || {};
}

function accountabilityTaskResponse(row: any) {
  const member = Array.isArray(row?.members) ? row.members[0] : row?.members;
  const person = accountabilityPerson(member);
  return {
    id: row.id,
    memberId: row.member_id,
    memberName: person.display_name || "",
    profession: row.profession || member?.profession || "",
    reason: row.reason,
    occurrence: Number(row.occurrence),
    title: row.title,
    riskLevel: row.risk_level,
    status: row.status,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    triggerDate: row.trigger_on,
    sourceType: row.source_type,
    sourceFingerprint: row.source_fingerprint,
    templateKey: row.template_key,
    templateVersion: row.template_version,
    subject: row.draft_subject,
    body: row.draft_body,
    recipientEmail: row.recipient_email || person.email || "",
    ccEmails: Array.isArray(row.cc_emails) ? row.cc_emails : [],
    missingFields: Array.isArray(row.missing_fields) ? row.missing_fields : [],
    holdReason: row.hold_reason || "",
    outcomeReason: row.outcome_reason || "",
    lastCopiedAt: row.last_copied_at,
    sentAt: row.sent_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function insertAccountabilityEvents(rows: any[]) {
  if (!rows.length) return;
  await db("accountability_email_events", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(rows),
  });
}

async function syncAccountabilityEmailTasks(context: Context) {
  leadership(context);
  const baseline = await latestAttendancePalms();
  const [memberRows, sessions, existingRows] = await Promise.all([
    db("members?status=eq.active&select=id,profession,people!inner(id,display_name,email)&order=created_at.asc"),
    db(`attendance_sessions?status=eq.confirmed&meeting_date=gt.${baseline.periodEnd}&meeting_date=lte.${taipeiDay()}&select=id,meeting_date,attendance_records(*)&order=meeting_date.asc`),
    db("accountability_email_tasks?select=member_id,reason,occurrence,trigger_on,source_type"),
  ]);
  const members = (memberRows || []).map((row: any) => {
    const person = accountabilityPerson(row);
    return {
      id: row.id,
      name: String(person.display_name || "").replace(/\s+/g, ""),
      email: String(person.email || "").trim(),
      profession: String(row.profession || ""),
    };
  });
  const missingMembers = members.filter((member: any) => !baseline.members.has(member.name));
  if (missingMembers.length) {
    throw Object.assign(new Error(`半年 PALMS 與現任會員對帳失敗：缺少 ${missingMembers.map((member: any) => member.name).join("、")}`), { status: 409 });
  }
  const memberById = new Map(members.map((member: any) => [member.id, member]));
  const totalsByMember = new Map(members.map((member: any) => [member.id, accountabilityTotals(baseline.members.get(member.name))]));
  const existingBaselineLevels = new Set((existingRows || []).map((row: any) => `${row.member_id}:${row.reason}:${row.occurrence}`));
  const candidates: any[] = [];

  const appendCandidate = (member: any, rule: any, triggerDate: string, sourceType: string, sessionId: string | null) => {
    const draft = accountabilityEmailDomain.renderDraft({
      memberName: member.name,
      reason: rule.reason,
      occurrence: rule.occurrence,
      periodStart: baseline.periodStart,
      periodEnd: sourceType === "palms_baseline" ? baseline.periodEnd : triggerDate,
      triggerDate,
      noticeDate: triggerDate,
    });
    candidates.push({
      member_id: member.id,
      reason: rule.reason,
      occurrence: rule.occurrence,
      title: draft.title,
      risk_level: draft.risk,
      status: draft.complete ? "pending_send" : "pending_data",
      profession: member.profession,
      period_start: baseline.periodStart,
      period_end: sourceType === "palms_baseline" ? baseline.periodEnd : triggerDate,
      trigger_on: triggerDate,
      source_type: sourceType,
      source_report_import_id: baseline.importId,
      source_attendance_session_id: sessionId,
      source_fingerprint: `${baseline.importId}:${sessionId || "baseline"}:${rule.reason}:${rule.occurrence}`,
      template_key: draft.templateKey,
      template_version: draft.templateVersion,
      draft_subject: draft.subject,
      draft_body: draft.body,
      recipient_email: member.email || null,
      cc_emails: [],
      missing_fields: draft.missing,
      created_by: context.personId,
    });
  };

  for (const member of members) {
    const totals = totalsByMember.get(member.id)!;
    for (const rule of highestReachedAccountabilityRules(totals)) {
      const levelKey = `${member.id}:${rule.reason}:${rule.occurrence}`;
      if (!existingBaselineLevels.has(levelKey)) appendCandidate(member, rule, baseline.periodEnd, "palms_baseline", null);
    }
  }

  for (const session of sessions || []) {
    for (const record of session.attendance_records || []) {
      const member = memberById.get(record.member_id);
      if (!member) continue;
      const before = totalsByMember.get(member.id)!;
      const after = addAccountabilityTotals(before, operationalCounts(record));
      for (const rule of accountabilityEmailDomain.crossings(before, after)) {
        appendCandidate(member, rule, session.meeting_date, "confirmed_attendance", session.id);
      }
      totalsByMember.set(member.id, after);
    }
  }

  if (candidates.length) {
    const inserted = await db("accountability_email_tasks?on_conflict=member_id,reason,occurrence,trigger_on", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Prefer: "resolution=ignore-duplicates,return=representation",
      },
      body: JSON.stringify(candidates),
    });
    await insertAccountabilityEvents((inserted || []).map((row: any) => ({
      task_id: row.id,
      event_type: "generated",
      actor_id: context.personId,
      detail: {
        sourceType: row.source_type,
        sourceFingerprint: row.source_fingerprint,
        templateVersion: row.template_version,
      },
    })));
  }
}

async function accountabilityEmailTasks(context: Context) {
  await syncAccountabilityEmailTasks(context);
  const rows = await db("accountability_email_tasks?select=*,members!inner(id,profession,people!inner(display_name,email))&order=trigger_on.desc,created_at.desc");
  return (rows || []).map(accountabilityTaskResponse);
}

async function accountabilityEmailTask(id: string) {
  if (!UUID_REFERENCE.test(id)) throw new Error("當責信任務識別碼格式不正確");
  const rows = await db(`accountability_email_tasks?id=eq.${encodeURIComponent(id)}&select=*&limit=1`);
  const task = rows?.[0];
  if (!task) throw Object.assign(new Error("找不到指定的當責信任務"), { status: 404 });
  return task;
}

async function updateAccountabilityEmailTask(id: string, patch: any) {
  const rows = await db(`accountability_email_tasks?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify(patch),
  });
  if (!rows?.[0]) throw Object.assign(new Error("當責信任務已更新，請重新整理"), { status: 409 });
  return rows[0];
}

function accountabilityReason(value: unknown) {
  const reason = String(value || "").trim();
  if (!reason || [...reason].length > 500) throw new Error("請填寫 500 字內的處理原因");
  return reason;
}

async function accountabilityEmailsApi(request: Request, context: Context) {
  leadership(context);
  if (request.method === "GET") {
    const tasks = await accountabilityEmailTasks(context);
    return { tasks, generatedAt: new Date().toISOString(), sendsEmail: false, requiresApproval: false };
  }
  if (request.method !== "POST") throw Object.assign(new Error("不支援的操作"), { status: 405 });
  const body = await requestBody(request);
  const id = String(body.id || "");
  const task = await accountabilityEmailTask(id);
  const now = new Date().toISOString();
  let eventType = "";
  let detail: any = {};

  if (body.action === "record-copy") {
    await updateAccountabilityEmailTask(id, { last_copied_at: now, last_copied_by: context.personId });
    eventType = "copied";
    detail = { field: ["subject", "body", "all"].includes(body.field) ? body.field : "all", templateVersion: task.template_version };
  } else if (body.action === "mark-sent") {
    if (!Array.isArray(task.missing_fields) || task.missing_fields.length) throw new Error("必要資料尚未補齊，不能標記已寄送");
    if (!["pending_send", "held"].includes(task.status)) throw new Error("這筆任務目前不能標記已寄送");
    await updateAccountabilityEmailTask(id, {
      status: "sent",
      sent_at: now,
      sent_by: context.personId,
      sent_subject: task.draft_subject,
      sent_body: task.draft_body,
      hold_reason: null,
      outcome_reason: null,
    });
    eventType = "sent";
    detail = { templateVersion: task.template_version, sentAt: now };
  } else if (body.action === "hold") {
    if (task.status === "sent") throw new Error("已寄送任務不可改為暫緩");
    const reason = accountabilityReason(body.reason);
    await updateAccountabilityEmailTask(id, { status: "held", hold_reason: reason, outcome_reason: null });
    eventType = "held";
    detail = { reason };
  } else if (body.action === "not-applicable") {
    if (task.status === "sent") throw new Error("已寄送任務不可改為不適用");
    const reason = accountabilityReason(body.reason);
    await updateAccountabilityEmailTask(id, { status: "not_applicable", outcome_reason: reason, hold_reason: null });
    eventType = "not_applicable";
    detail = { reason };
  } else if (body.action === "restore") {
    if (!["held", "not_applicable"].includes(task.status)) throw new Error("這筆任務不需要恢復");
    const status = Array.isArray(task.missing_fields) && task.missing_fields.length ? "pending_data" : "pending_send";
    await updateAccountabilityEmailTask(id, { status, hold_reason: null, outcome_reason: null });
    eventType = "restored";
    detail = { status };
  } else {
    throw new Error("不支援的當責信操作");
  }

  await insertAccountabilityEvents([{ task_id: id, event_type: eventType, actor_id: context.personId, detail }]);
  const tasks = await accountabilityEmailTasks(context);
  return { tasks, message: body.action === "mark-sent" ? "已保存人工寄送紀錄" : "當責信任務已更新" };
}

function boardContent(value: unknown) {
  const content = String(value || "").trim();
  if (!content) throw new Error("留言內容不可空白");
  if ([...content].length > 1000) throw new Error("留言內容不可超過 1000 字");
  return content;
}

function boardClientReference(value: unknown) {
  const reference = String(value || "");
  if (!BOARD_CLIENT_REFERENCE.test(reference)) throw new Error("留言識別碼格式不正確");
  return reference;
}

function legacyBoardCreatedAt(value: unknown) {
  const date = new Date(String(value || ""));
  const earliest = Date.UTC(2020, 0, 1);
  const latest = Date.now() + 5 * 60 * 1000;
  if (Number.isNaN(date.getTime()) || date.getTime() < earliest || date.getTime() > latest) {
    throw new Error("舊留言時間格式不正確");
  }
  return date.toISOString();
}

async function committeeBoardPosts(context: Context) {
  const rows = await db(
    `announcements?kind=eq.${COMMITTEE_BOARD_KIND}&status=eq.ready&select=id,body,author_name,author_role,created_at,created_by&order=created_at.desc&limit=${COMMITTEE_BOARD_LIMIT}`,
  );
  return (rows || []).map((row: any) => ({
    id: row.id,
    content: row.body,
    authorName: row.author_name,
    authorRole: row.author_role,
    createdAt: row.created_at,
    canDelete: ["admin", "vp"].includes(context.role) || row.created_by === context.personId,
  }));
}

async function insertCommitteeBoardRows(rows: any[]) {
  if (!rows.length) return;
  await db("announcements?on_conflict=source_reference", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Prefer: "resolution=ignore-duplicates,return=minimal",
    },
    body: JSON.stringify(rows),
  });
}

async function committeeBoardApi(request: Request, context: Context) {
  if (request.method === "GET") return { posts: await committeeBoardPosts(context) };
  if (request.method !== "POST") throw Object.assign(new Error("不支援的操作"), { status: 405 });
  const body = await requestBody(request);

  if (body.action === "create") {
    const reference = boardClientReference(body.clientReference);
    const publishedAt = new Date().toISOString();
    await insertCommitteeBoardRows([{
      kind: COMMITTEE_BOARD_KIND,
      body: boardContent(body.content),
      status: "ready",
      created_by: context.personId,
      author_name: context.name,
      author_role: context.role,
      source_reference: `web:${reference}`,
      created_at: publishedAt,
    }]);
    return { publishedAt, posts: await committeeBoardPosts(context) };
  }

  if (body.action === "import-legacy") {
    const legacyPosts = Array.isArray(body.posts) ? body.posts.slice(0, COMMITTEE_BOARD_LIMIT) : [];
    const rows = legacyPosts
      .filter((post: any) => post?.authorName === context.name && post?.authorRole === context.role)
      .map((post: any) => {
        const reference = boardClientReference(post.id);
        return {
          kind: COMMITTEE_BOARD_KIND,
          body: boardContent(post.content),
          status: "ready",
          created_by: context.personId,
          author_name: context.name,
          author_role: context.role,
          source_reference: `local:${reference}`,
          created_at: legacyBoardCreatedAt(post.createdAt),
        };
      });
    await insertCommitteeBoardRows(rows);
    return { imported: rows.length, posts: await committeeBoardPosts(context) };
  }

  if (body.action === "delete") {
    const id = String(body.id || "");
    if (!UUID_REFERENCE.test(id)) throw new Error("留言識別碼格式不正確");
    const rows = await db(
      `announcements?id=eq.${encodeURIComponent(id)}&kind=eq.${COMMITTEE_BOARD_KIND}&status=eq.ready&select=id,created_by&limit=1`,
    );
    const post = rows?.[0];
    if (!post) return { posts: await committeeBoardPosts(context) };
    if (!["admin", "vp"].includes(context.role) && post.created_by !== context.personId) {
      throw Object.assign(new Error("只能刪除自己發布的留言"), { status: 403 });
    }
    const now = new Date().toISOString();
    await db(`announcements?id=eq.${encodeURIComponent(id)}&kind=eq.${COMMITTEE_BOARD_KIND}&status=eq.ready`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({
        status: "cancelled",
        deleted_at: now,
        deleted_by: context.personId,
        updated_at: now,
      }),
    });
    return { posts: await committeeBoardPosts(context) };
  }

  throw new Error("不支援的留言板操作");
}

const interviewTemplateApi = createInterviewTemplateApi({ loadTemplate: async (name: string) => (await serviceFetch(`/storage/v1/object/authenticated/form-templates/${name}`)).text() });
const trainingCatalogApi = createTrainingCatalogApi({ db });
const saveRenewalDocument=createRenewalDocumentSaver({db,serviceFetch,sha256Text,queueCleanup:async(task,path)=>queueStorageDeletionJobs(task.source_reference,task.id,[{bucket_id:"case-files",object_path:path}]),sha256Bytes:async(bytes)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),byte=>byte.toString(16).padStart(2,"0")).join("")});
const renewalFoundationsApi = createRenewalFoundationsApi({ db, taskDirectory, taskSource: TASK_SOURCE, measure: createFoundationMeasurements({ reportImports, reportCategory, downloadReport }) });

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors(request) });
  if (!supabaseUrl || !anonKey || !serviceKey) return respond(request, 500, { message: "Supabase Edge API 環境設定不完整" });
  const url = new URL(request.url);
  const path = routePath(url);
  try {
    const bodyForIdentity = request.method === "GET" ? null : await request.clone().json().catch(() => ({}));
    const identity = url.searchParams.get("identity") || bodyForIdentity?.identity || "";
    const context = await authenticate(request, identity);
    let result;
    if (path === "/api/monthly-awards") result = await monthlyAwardsApi(request, url, context);
    else if (path === "/api/month-end") result = await monthEndApi(request, url, context, request.method === "POST" ? await requestBody(request) : undefined);
    else if (path === "/api/partner-reports") result = await partnerReportsApi(request, url, context);
    else if (path === "/api/member-interactions") result = await memberInteractionsApi(request, url, context);
    else if (path === "/api/monthly-data") result = await monthlyDataApi(request, url, context);
    else if (path === "/api/renewal-data") result = await renewalDataApi(request, url, context);
    else if (path === "/api/training-catalog") result = await trainingCatalogApi(request, context);
    else if (path === "/api/renewal-foundations") result = await renewalFoundationsApi(request, context);
    else if (path === "/api/committee-meetings") result = await committeeMeetingsApi(request, context);
    else if (path === "/api/new-member-registration") result = await newMemberRegistrationApi(request, context);
    else if (path === "/api/member-departure") result = await memberDepartureApi(request, context);
    else if (path === "/api/message-templates") result = await messageTemplatesApi(request, context);
    else if (path === "/api/ai-settings") result = await aiSettingsApi(request, context);
    else if (path === "/api/ai-chat") result = await aiChatApi(request, context);
    else if (path === "/api/analysis-snapshot") result = await analysisSnapshotApi(request, context);
    else if (path === "/api/analysis-draft") result = await analysisDraftApi(request, context);
    else if (path === "/api/analysis-snapshots") result = await analysisSnapshotsApi(context);
    else if (path === "/api/tasks") result = await tasksApi(request, context);
    else if (path === "/api/annual-handover") result = await annualHandoverApi(request, context);
    else if (path === "/api/case-states") result = await caseStatesApi(request, context);
    else if (path === "/api/task-file") result = await taskFileApi(request, url, context);
    else if (path === "/api/interview-template") result = await interviewTemplateApi(request, url, context);
    else if (path === "/api/company") result = await companyApi(url);
    else if (path === "/api/test-data-reset") result = await testResetApi(request, context);
    else if (path === "/api/line-groups") result = await lineGroupsApi(request, context);
    else if (path === "/api/line-reminders") result = await lineRemindersApi(request, context);
    else if (path === "/api/attendance") result = await attendanceApi(request, url, context);
    else if (path === "/api/accountability-emails") result = await accountabilityEmailsApi(request, context);
    else if (path === "/api/announcements") result = await committeeBoardApi(request, context);
    else throw Object.assign(new Error("找不到指定的應用服務"), { status: 404 });
    return respond(request, 200, result);
  } catch (error) {
    console.error(path, error);
    const status = Number((error as any)?.status || 400);
    const payload: any = { message: String((error as any)?.message || error).slice(0, 300) };
    if ((error as any)?.issues) payload.issues = (error as any).issues;
    return respond(request, status >= 400 && status <= 599 ? status : 500, payload);
  }
});
