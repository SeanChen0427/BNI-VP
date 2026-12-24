// 月底綠燈提醒：以當月 PALMS 實績計算每位會員在最後一次例會前還差多少。
// 視窗＝（上月止半年 PALMS − 滾出月份單月 PALMS）＋當月實績＋剩餘例會（假設正常出席）。
// 計分只用 score.mjs，升綠組合與出席例外只用 diagnostics.mjs，不另立門檻判定。
import { scoreMember, reportTotalWeeks } from "./score.mjs";
import { selectGreenPath, attendanceAlternatives } from "./diagnostics.mjs";

const FIELDS = ["present", "absent", "late", "medical", "substitute", "refGivenInternal", "refGivenExternal",
  "refReceivedInternal", "refReceivedExternal", "visitors", "oneToOne", "tyfcb", "ceu"];
const REFERRAL_TIERS = [[1.5, 20], [1.2, 15], [0.8, 10], [0.6, 5]];
const ONE_TO_ONE_TIERS = [[2.0, 15], [1.0, 10], [0.5, 5]];
const EDUCATION_TIERS = [[6, 15], [4, 10], [2, 5]];
const EPS = 1e-9;
const isoDay = (date) => date.toISOString().slice(0, 10);

// 例會固定每週二；只數截止日之後、當月之內的週二。
export function remainingMeetings(month, asOf) {
  const [year, monthNumber] = month.split("-").map(Number);
  const dates = [];
  for (let day = 1; ; day += 1) {
    const date = new Date(Date.UTC(year, monthNumber - 1, day));
    if (date.getUTCMonth() !== monthNumber - 1) return dates;
    if (date.getUTCDay() === 2 && isoDay(date) > asOf) dates.push(isoDay(date));
  }
}

export function monthEndWindow(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  const first = (offset) => new Date(Date.UTC(year, monthNumber - 1 + offset, 1));
  const last = (offset) => new Date(Date.UTC(year, monthNumber + offset, 0));
  return {
    window: { start: isoDay(first(-5)), end: isoDay(last(0)) },
    half: { start: isoDay(first(-6)), end: isoDay(last(-1)) },
    rolledOut: { start: isoDay(first(-6)), end: isoDay(last(-6)) },
  };
}

function gaps(scored, member) {
  const { weeks, metrics, scores } = scored;
  const build = (item, tiers, score, needed) => tiers.filter(([, points]) => points > score)
    .map(([threshold, points]) => ({ item, tierScore: points, pointsGain: points - score, extraActions: Math.max(0, needed(threshold)) }));
  return [
    ...build("referral", REFERRAL_TIERS, scores.referral, (t) => Math.ceil(t * weeks - metrics.refGiven - EPS)),
    ...build("oneToOne", ONE_TO_ONE_TIERS, scores.oneToOne, (t) => Math.ceil(t * weeks - member.oneToOne - EPS)),
    ...build("education", EDUCATION_TIERS, scores.education, (t) => Math.ceil(t - metrics.ceu - EPS)),
  ];
}

export function buildMonthEnd({ month, asOf, half, rolledOut, current, roster, newMembers = [] }) {
  const byName = (report) => new Map(report.members.map((member) => [member.name, member]));
  const halfBy = byName(half), rolledBy = byName(rolledOut), currentBy = byName(current);
  const meetings = remainingMeetings(month, asOf);
  const adjusted = new Set();
  const combine = (name) => {
    const total = { name };
    for (const field of FIELDS) {
      const carried = (halfBy.get(name)?.[field] || 0) - (rolledBy.get(name)?.[field] || 0);
      if (carried < -EPS) adjusted.add(name);
      total[field] = Math.max(0, carried) + (currentBy.get(name)?.[field] || 0);
    }
    return total;
  };
  // 全部原始會員決定完整週數，不因離會者排除而縮短。
  const everyone = [...new Set([...halfBy.keys(), ...currentBy.keys()])].map(combine);
  const weeksToDate = reportTotalWeeks(everyone);
  const totalWeeks = weeksToDate + meetings.length;
  const missing = [];
  const members = [];
  const newNames = new Set(newMembers);
  for (const name of new Set([...roster, ...newMembers])) {
    if (!currentBy.has(name)) { missing.push(name); continue; }
    const toDate = combine(name);
    const projectedMember = { ...toDate, present: toDate.present + meetings.length };
    const now = scoreMember(toDate, weeksToDate);
    const scored = scoreMember(projectedMember, totalWeeks);
    const base = {
      name, newMember: newNames.has(name), currentTotal: now.total, currentLight: now.light,
      projectedTotal: scored.total, projectedLight: scored.light, scores: scored.scores, weeks: scored.weeks,
      metrics: { referral: scored.metrics.refGiven, oneToOne: projectedMember.oneToOne, education: scored.metrics.ceu, visitors: scored.metrics.visitors, tyfcb: scored.metrics.tyfcb },
      equivalentAbsence: scored.equivalentAbsence, needsReview: adjusted.has(name),
    };
    if (scored.light === "green") { members.push({ ...base, status: "green" }); continue; }
    const selected = selectGreenPath(gaps(scored, projectedMember), 70 - scored.total);
    const { controllableCeiling, attendanceBlocksGreen, alternatives } = attendanceAlternatives(scored);
    const actions = Object.fromEntries(["oneToOne", "referral", "education"]
      .map((item) => [item, selected.path.find((option) => option.item === item)?.extraActions || 0]));
    members.push({
      ...base, status: attendanceBlocksGreen ? "attendance" : "gap", gap: 70 - scored.total, actions,
      actionCount: selected.cost, reachableTotal: scored.total + selected.gain, controllableCeiling, alternatives,
      droppingFromGreen: now.light === "green",
    });
  }
  const order = { gap: 0, attendance: 1, green: 2 };
  members.sort((a, b) => order[a.status] - order[b.status] || (a.actionCount || 0) - (b.actionCount || 0) || b.projectedTotal - a.projectedTotal || a.name.localeCompare(b.name, "zh-Hant"));
  return {
    schema: "fulian.month-end.v1", month, asOf, window: monthEndWindow(month).window, remainingMeetings: meetings,
    recordedWeeksThisMonth: reportTotalWeeks(current.members), totalWeeks, members, missing,
    counts: Object.fromEntries(["green", "gap", "attendance"].map((status) => [status, members.filter((m) => m.status === status).length])),
  };
}
