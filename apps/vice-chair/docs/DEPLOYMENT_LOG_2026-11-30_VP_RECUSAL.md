# 2026-11-30 副主席本人續約的主訪代理修補

Sean 確認卡在副主席本人續約的開票步驟，並明確同意由本案主訪委員代理開票及後續董顧確認、公告、結案；本人持續迴避。

## 變更及邊界

- `core/case-domain.js` 是前後端案件管理判斷唯一來源。只有當期有效主訪委員可代理當期副主席本人的決議案件；一般委員、陪訪及其他案件均不擴權。
- 代理人可接續回饋／投票通知、開票、三長群、登記董顧實際回覆、公告及結案；可下載無具名票向的結果圖。不授予重設、代填他人回饋或查閱他人的具名票向。
- 以現行六個資料庫函式的指紋及精確條件做單一交易補丁，新增服務端權限 helper；保留函式 OID、ACL、業務邏輯與歷史資料。未觸及主席隔離、計分、會員資格及自動決議。
- [套用 SQL](../../../supabase/manual-deployments/20261130-vp-recusal/001-decision-delegate.apply.sql) 是手動補丁，不重放舊 migration。

## 驗證與發布狀態

隔離 PostgreSQL 驗證已通過 37 項，涵蓋本案代理、本人迴避、角色有效性、投票基數、開票、投票呼喚、結案、回饋原樣保存、版本衝突、RPC 存取、OID／ACL 保持及 rollback 後原始指紋復原。瀏覽器以合成案件確認代理提示、開票成功及投票通知接續；未以正式會員案件自動送出測試。

完整 `npm run check`：385／385 通過，稽核 0 錯誤、17 項既有 CSS 改善提醒；BNI 官方回歸 46／46。沒有略過或刪減回歸案例。瀏覽器合成案件驗證主訪可開票、接續三長群、董顧確認、人工公告及結案；390px 手機畫面確認結果彙總圖可用、具名票向隱藏且重設不可用。陪訪仍無管理權，申請者導回案件清單。

## 正式發布結果

- 正式資料庫已以 `db query --file` 套用單一交易補丁，沒有重放 migration、更新 CLI migration ledger 或執行業務資料 DML。
- 主席 `chair_boundary_source_analysis` 仍為原 RESTRICTIVE SELECT policy；`edge_apply_due_committee_handoffs` body MD5 維持 `a492d816864f38014f7e1be613034f50`，來源隔離 guard 完整保留。
- 新增兩個 private helper 僅 postgres／service_role 可執行；未授權 anon／authenticated。Supabase Security Advisors 前後完全一致，均為原有 5 項 WARN，沒有新增。
- `app-api` 最終 v97 為 ACTIVE，`verify_jwt=true`。正式 bundle 已查回核對 `index.ts` 與 `case-domain.js` 為本次來源。原 v95 的 `interview-template-domain.js` 尚未包含先前僅前端使用的續約自動預選 helper；本次從原 bundle 擷取並保留該後端依賴，沒有夾帶那項差異。中間 v96 已由這次精準保留依賴的 v97 取代。
- 最終後端 ESZIP SHA-256：`4258f71db6e12f2315c3eabaa673ec7004be3fd978b559bc26808cd177420fc3`。正式原碼備份、函式原定義及前後 catalog 留於本機臨時隔離目錄 `/private/tmp/fulian-recusal-production-backup/`；回復方式見本次 SQL，不能以舊 migration 取代。
- 前端 commit：`41f1f4d0d5d091cff5cc3c7860f14bb416952a99`；[GitHub Pages 部署 #46349791262](https://github.com/SeanChen0427/BNI-VP/actions/runs/46349791262) 為 completed／success。10 個本次公開前端檔以無查詢參數正式網址比對內容及 SHA-256，10／10 相符，使用者版號 v1.10.4。
- 正式唯讀診斷確認目前 1 筆未結案的副主席本人案件，已有 1 位符合本案代理資格的主訪，且申請者不是主訪；未代開票、代填或修改原案件。
- 發布使用從 GitHub main 建立的隔離工作副本，只提交本次 36 個明確來源檔；主要工作目錄原有其他修改、歷史記錄與私密鏡像均保留。

## 補丁後函式指紋

緊急回復前須核對目前定義仍符合下表；若已有後續修補，不直接覆蓋。[驗證 SQL](../../../supabase/manual-deployments/20261130-vp-recusal/001-decision-delegate.verify.sql)、[本次 rollback](../../../supabase/manual-deployments/20261130-vp-recusal/001-decision-delegate.rollback.sql)。

| 函式 | Body MD5 |
|---|---|
| private.can_manage_task_decision | b9df7b78ce67452d959c5004a004be16 |
| private.delegated_case_closure | 1d1edd6743a47043c492fab954468cb3 |
| private.protect_case_closure | ae472cb4a334bc89399240822cbc0c48 |
| private.validate_feedback_write | f598dd5d01763c70271d3380d995a5d6 |
| public.edge_mark_task_result_announcement_sent | 2351da27e323e1fe33ddbd05d0e687f6 |
| public.edge_prepare_case_feedback_call | d0bba76f096bba0c66d0f8c6a662f4c2 |
| public.edge_prepare_case_vote_call | 5277b2179ef792be6b7bf9d5bb9ce188 |
| public.edge_save_case_state_as_user | 5553e3ca4a09589b3bb1ec15337eddd5 |
