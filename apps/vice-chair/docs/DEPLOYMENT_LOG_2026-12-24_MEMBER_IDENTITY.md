# 2026-12-24 v1.10.5 新會員姓名更正與 PALMS 合併

Sean 要求先做快照，並於 2026-12-24 明確指示「直接上線」。

## 上線前快照

- 本機私密目錄 `apps/vice-chair/backups/pre-v1.10.5-20261224/`：61 張正式資料表 3,140 筆、操作紀錄 47,395 筆、資料庫結構、app-api v97 原碼、前端 main `75590fc`。
- 61 張表已在隔離資料庫逐筆還原一致；Storage 檔案本體、Auth 帳號與密鑰不在範圍，本次未變更。

## 發布結果

- 資料庫：以[套用 SQL](../../../supabase/manual-deployments/20261224-new-member-identity/001-identity.apply.sql)單一交易套用，未重放 migration。身分鎖函式 MD5 由 `02c667457df6d5729bf356ba1275e466` 變為 `84104174d9b89dd257d6c2a38f381eb5`；主席隔離 guard 仍為 `a492d816864f38014f7e1be613034f50`。
- 正式庫以強制回復的交易實測：可更正、直接改名仍被拒絕、回饋與投票不變、無殘留。瀏覽器角色不可讀更正紀錄或執行新函式。
- `app-api` v98 為 ACTIVE、`verify_jwt=true`，43 個原始檔查回一致；沿用 v97 的 `interview-template-domain.js`，未夾帶其差異。
- 前端 commit `351de3ea0ffadfadb0fa076eeed4113e1ff43993`，GitHub Pages 部署 51548177541 成功；31 個公開前端檔與正式網址內容相符。
- 上線後工作 31、投票 131、回饋 105，與上線前相同；未修改任何既有姓名。

## 驗證範圍

測試 390／390、稽核 0 錯誤、BNI 官方回歸 46／46。Sean 於 2026-12-24 上線後回報正式環境操作正常。

## 回復

依序回復前端 `75590fc`、app-api v97 原碼，再執行[rollback SQL](../../../supabase/manual-deployments/20261224-new-member-identity/001-identity.rollback.sql)。更正紀錄表保留；整批覆蓋正式資料須先經 Sean 同意。
