// PALMS 姓名對帳規則：PALMS 是正式姓名的唯一依據。
// 只有「完全一致」或「中文姓名完全一致、僅多出英文名」且兩邊都唯一時才自動採用；
// 錯字、少字只列為建議，由副主席確認，不自動猜測。

export function identityKey(value) {
  return String(value || "").normalize("NFKC").replace(/\s+/g, "").toLocaleLowerCase("zh-TW");
}

export function hanKey(value) {
  return (String(value || "").normalize("NFKC").match(/\p{Script=Han}/gu) || []).join("");
}

function editDistance(left, right) {
  const a = [...left];
  const b = [...right];
  let row = b.map((_, index) => index + 1);
  row.unshift(0);
  a.forEach((char, i) => {
    const next = [i + 1];
    b.forEach((other, j) => next.push(Math.min(next[j] + 1, row[j + 1] + 1, row[j] + (char === other ? 0 : 1))));
    row = next;
  });
  return row[b.length];
}

function similar(left, right) {
  const a = hanKey(left);
  const b = hanKey(right);
  if (a.length < 2 || b.length < 2) return false;
  return a === b || a.includes(b) || b.includes(a) || (Math.min(a.length, b.length) >= 3 && editDistance(a, b) <= 1);
}

const count = (values, key) => values.filter(value => value === key).length;

export function matchPendingToPalms(pending, palmsNames, officialNames) {
  const names = (palmsNames || []).map(name => String(name || "").trim()).filter(Boolean);
  const palmsKeys = names.map(identityKey);
  const palmsHan = names.map(hanKey);
  const pendingKeys = (pending || []).map(item => identityKey(item.display_name));
  const pendingHan = (pending || []).map(item => hanKey(item.display_name));
  const officialKeys = (officialNames || []).map(identityKey);
  const officialHan = (officialNames || []).map(hanKey);
  const result = { matched: [], ambiguous: [], suggestions: [], missing: [] };

  (pending || []).forEach((item, index) => {
    const key = pendingKeys[index];
    const han = pendingHan[index];
    if (palmsKeys.includes(key)) {
      if (count(palmsKeys, key) === 1 && count(pendingKeys, key) === 1 && !officialKeys.includes(key)) {
        result.matched.push({ item, palmsName: names[palmsKeys.indexOf(key)] });
      } else result.ambiguous.push({ item });
      return;
    }
    if (han.length >= 2 && palmsHan.includes(han)) {
      if (count(palmsHan, han) === 1 && count(pendingHan, han) === 1 && !officialHan.includes(han)) {
        result.matched.push({ item, palmsName: names[palmsHan.indexOf(han)] });
      } else result.ambiguous.push({ item });
      return;
    }
    const candidates = names.filter((name, position) =>
      !officialKeys.includes(palmsKeys[position]) && !pendingKeys.includes(palmsKeys[position])
      && similar(item.display_name, name));
    if (candidates.length) result.suggestions.push({ item, candidates });
    else result.missing.push({ item });
  });
  return result;
}
