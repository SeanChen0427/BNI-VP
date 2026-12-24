(() => {
  const RELEASES = Object.freeze([
    Object.freeze({version:"1.11.0",publishedAt:"2026-12-24",title:"新增月底紅綠燈提醒",level:"important",audience:"副主席、會員委員",changes:Object.freeze(["「會員關懷」選單分為「會員關懷表單」與「月底紅綠燈提醒」，原本的會員關懷儀表板改由「會員關懷表單」進入，內容不變。","月底紅綠燈提醒以前五個月加本月資料，列出每位會員還差多少一對一、引薦與培訓；只有因出席無法綠燈者，才建議來賓或引薦金額。"]),howTo:"每月最後一次例會前，副主席到「會員關懷 > 月底紅綠燈提醒」匯入本月 1 日至今天的 PALMS；會員委員可查看名單並複製提醒文字，自行傳給夥伴。",impact:"預估以剩餘例會正常出席計算，不取代正式燈號；月初的黃燈突圍照舊，系統不會自動發送 LINE。"}),
    Object.freeze({version:"1.10.5",publishedAt:"2026-12-24",title:"新會員姓名可更正，並以 PALMS 姓名為準",level:"important",audience:"副主席",changes:Object.freeze(["新會員案件建立後可隨時更正姓名與專業別，訪談、回饋及投票內容完整保留，並留下更正紀錄。","匯入半年 PALMS 時，只多打英文名的新會員會自動採用 PALMS 姓名並合併；同名或錯字不猜測，會列出來請你確認。"]),howTo:"在進行中案件按「更正資料」，或到「系統與個人設定」的新會員登錄與資料更正，選擇案件後修改並儲存。",impact:"成為正式會員後姓名以 PALMS 為準，不能手動修改；已產生的 Word 與已發出的 LINE 通知不會跟著改變。"}),
    Object.freeze({version:"1.10.4",publishedAt:"2026-11-30",title:"副主席本人續約可由主訪委員接續流程",level:"important",audience:"副主席、會員委員",changes:Object.freeze(["副主席本人為申請者時，由本案有效主訪委員代理開票、通知、董顧確認登記、公告及結案。","副主席本人持續迴避；原回饋、投票與資格快照完整保留。"]),howTo:"由本案主訪委員以會員委員帳號登入並選擇自己的姓名，重新整理後開啟原案件，達回饋門檻即可開票。",impact:"代理權只限本案，不新增其他案件管理權、重設權或查閱他人的具名票向。"}),
    Object.freeze({version:"1.10.3",publishedAt:"2026-10-25",title:"訪談儲存與下一步按鈕更清楚",level:"normal",audience:"副主席、會員委員",changes:Object.freeze(["續約及期中訪談明確標示「① 儲存訪談表單並下載 Word」，成功後再按「② 下一步：委員會內部評估」。","暫存草稿與完成本頁分開說明；續約內部評估完成後進入回饋，期中內部評估完成後結案。"]),howTo:"共同訪談完成後先儲存第一份 Word，再由委員按下一步填寫內部評估；兩份文件仍分開下載。",impact:"操作順序、保存檢查與案件流程維持，未改動既有案件或正式資料。"}),
    Object.freeze({version:"1.10.2",publishedAt:"2026-10-25",title:"修正手機建立期中案件的會員選擇",level:"important",audience:"副主席、會員委員",changes:Object.freeze(["期中、續約等現任會員案件改用可搜尋的會員下拉選單，選取後自動帶入專業類別。","期中關懷僅能選現任會員；新會員申請使用獨立欄位，離會補訪保留獨立名單。"]),howTo:"重新整理案件清單後建立案件，選擇期中關懷，再從會員下拉選單點選；可先輸入姓名或專業篩選。",impact:"只修正建立畫面，不修改既有案件或會員資料。"}),
    Object.freeze({version:"1.10.1",publishedAt:"2026-10-25",title:"續約數據自動預選達標狀態",level:"normal",audience:"副主席、會員委員",changes:Object.freeze(["載入正式 PALMS 後，依表上標準預選一對一、培訓、嘉賓及引薦的達標或未達。","分會嘉賓門檻填妥後同步判斷；可手動調整，同資料重新開啟時保留選擇。"]),howTo:"重新整理續約訪談頁並載入對應期間 PALMS，即可查看預選結果。",impact:"缺資料不判未達；切換期間、數值或門檻會重新判斷，已進入回饋的保存原件不變。"}),
    Object.freeze({version:"1.10.0",publishedAt:"2026-10-25",title:"期中關懷改用兩份新版公版",level:"important",audience:"副主席、會員委員",changes:Object.freeze(["同一案件先與會員完成 13 題訪談，保存後再進入委員會內部評估。","兩份 V1.1 Word 分別保存與下載；兩份都完成才結案，維持不經回饋與投票。"]),howTo:"重新整理後開啟期中關懷案件，先保存訪談 Word，再完成內部評估並保存第二份 Word。",impact:"舊版停止新填寫及新產檔；已保存舊案保留原件。內部評估不會覆寫正式 PALMS 分數或燈號。"}),
    Object.freeze({
      version: "1.9.0", publishedAt: "2026-10-25", title: "續約改用兩份中心區新版公版", level: "important",
      audience: "副主席、會員委員",
      changes: Object.freeze(["同一續約案件先完成會員續約訪談，再到獨立頁面填寫委員會內部評估。", "兩份 V1.1 Word 各自保存及下載，兩份都保存完成才進入委員回饋。"]),
      howTo: "重新整理後開啟續約案件。與會員完成訪談並保存第一份 Word，結束共同訪談後按「前往內部評估」，保存第二份後進入回饋。",
      impact: "舊版停止新填寫及新產檔；已保存舊案沿用原件與既有流程。修改新版訪談後，需重新保存對應的內部評估。"
    }),
    Object.freeze({
      version: "1.8.16", publishedAt: "2026-10-25", title: "全面更新中心區會員訪談公版 V1.1", level: "important",
      audience: "副主席、會員委員",
      changes: Object.freeze(["新會員與轉換行業別改用最新中心區 V1.1 公版，完整填寫 A～F 區與獨立的會員制度與權益確認書。", "新增公司團隊人數、事業願景、多選題與商務名單關係；MSP 依新版填入兩組上／下課程日期。"]),
      howTo: "重新整理後由案件開啟訪談，依新版填答並分別核對兩份簽名及日期，最後完成訪談並產生 Word。",
      impact: "舊版停止新填寫與產檔；已保存的歷史 Word 保留。舊草稿的新制度確認須重新核對，內部紀錄不輸出至公版。"
    }),
    Object.freeze({
      version: "1.8.15", publishedAt: "2026-10-06", title: "中心區績優回覆補齊近半年與全勤", level: "normal",
      audience: "副主席",
      changes: Object.freeze(["績優公告新增「複製中心區回覆」，一併帶出單月四項、近半年五項及全勤獎。", "近半年隨所選月份往前六個月；全勤須出席完整半年，且缺席、請假、代理人、遲到皆為零。"]),
      howTo: "首頁選擇公告月份，按「複製中心區回覆」即可貼上 LINE；下方可先展開查看全文。",
      impact: "僅比較目前仍在會的會員，一對一採 PALMS 會面次數，同分全部並列；缺少完整半年資料時會提示補齊。"
    }),
    Object.freeze({
      version: "1.8.14", publishedAt: "2026-10-06", title: "績優公告統一首頁表格樣式", level: "normal",
      audience: "副主席",
      changes: Object.freeze(["績優公告沿用每月資料更新的分欄表格、標題與頁尾，統一字級、留白及按鈕。", "移除金色卡片樣式，手機沿用同一套單欄排版。"]),
      howTo: "重新整理首頁，在「每月資料更新」下方查看績優公告。",
      impact: "僅調整呈現；月份選擇、現役評比、全部並列及 LINE 複製維持。"
    }),
    Object.freeze({
      version: "1.8.13", publishedAt: "2026-10-06", title: "每月績優公告與 LINE 複製", level: "normal",
      audience: "副主席",
      changes: Object.freeze(["首頁每月資料更新下方新增四項績優公告，可切換月份查看姓名與成績；最高值相同者全部並列。", "僅評比目前仍在會且當月有資料的會員，可一鍵複製完整公告貼到 LINE 群。"]),
      howTo: "副主席登入首頁，找到「每月績優公告」，選擇資料月份後按「複製 LINE 公告」。",
      impact: "全零項目顯示本月無紀錄；缺資料不補零。只提供人工複製，不自動發送 LINE，也不修改會員資料或 BNI 計分。"
    }),
    Object.freeze({
      version: "1.8.12", publishedAt: "2026-10-06", title: "離會即同步現役名錄與人數", level: "normal",
      audience: "副主席、會員委員與系統管理員",
      changes: Object.freeze(["離會後立即排除現役名錄、會員人數與關懷選單，不必等待下次分析。", "建立案件前更新名單，後端阻擋離會會員的一般案件；離會訪談仍可安排。"]),
      howTo: "重新整理頁面即可查看最新現役名單；離會補訪仍從離會訪談或設定頁進入。",
      impact: "歷史報表與案件保留，個人分數不重算；統計依現任會員重新彙總。"
    }),
    Object.freeze({
      version: "1.8.11", publishedAt: "2026-10-01", title: "修正跨屆案件結案驗證", level: "normal",
      audience: "副主席與系統管理員",
      changes: Object.freeze(["修正結案鎖定歷史回饋時，誤將卸任作者視為無效成員的錯誤。", "原回饋內容與歸屬完整保留；新任副主席可在既有前置步驟完成後結案。"]),
      howTo: "重新整理案件頁，再按「結案存檔」。若尚未完成董顧確認或公告，請先補齊實際完成紀錄。",
      impact: "只修正既有回饋的原樣鎖定；新增、修改、迴避及已結案資料保護維持。"
    }),
    Object.freeze({
      version: "1.8.10", publishedAt: "2026-10-01", title: "換屆保留原案件回饋與投票", level: "normal",
      audience: "副主席、會員委員與系統管理員",
      changes: Object.freeze(["已開票案件沿用原委員名單、回饋門檻及投票紀錄，不因換屆換成新委員。", "新任副主席可依原決議接續董顧確認、公告及結案；新任委員不會收到舊案回饋待辦。"]),
      howTo: "重新整理案件決議頁，查看本案原有回饋與投票；依尚未完成的步驟繼續操作。",
      impact: "保留歷史票數、資格快照及原有結案條件，不會要求重投或自動結案。"
    }),
    Object.freeze({
      version: "1.8.9", publishedAt: "2026-10-01", title: "續約雷達接續月會決議", level: "normal",
      audience: "副主席、會員委員與系統管理員",
      changes: Object.freeze(["已結案月會確認不續約者，排除同一次續約雷達，不再重複提示排定續約訪談。", "追加更正為續約後可恢復追蹤，舊決議不影響下一次到期週期。"]),
      howTo: "月會決議或更正後，重新產出並確認分析；會員關懷頁顯示最新已發布結果。",
      impact: "保留月會原決議、會員主檔與案件，未把不續約當成已離會或完成續約。"
    }),
    Object.freeze({
      version: "1.8.8", publishedAt: "2026-10-01", title: "關懷報表閱讀排版修正", level: "normal",
      audience: "副主席、會員委員與系統管理員",
      changes: Object.freeze(["黃燈表格保留姓名、分數與下載欄寬，長建議在自己的欄位換行。", "結構性洞察分開摘要、逐人證據及關懷建議，方便閱讀。"]),
      howTo: "重新整理會員關懷頁即可看到新排版；手機可在表格內左右滑動。",
      impact: "調整閱讀版面，分析內容、數量與分數維持不變。"
    }),
    Object.freeze({
      version: "1.8.7", publishedAt: "2026-10-01", title: "續約雷達與升綠建議修正", level: "normal",
      audience: "副主席、會員委員與系統管理員",
      changes: Object.freeze(["新分析會排除同一到期週期中已結案的續約案件，不再等待中心區同步；投票中或重新開案者仍保留提醒。", "升綠建議列出一對一、引薦與培訓的明確數量；只有缺席扣分造成基本項全滿仍不足70分，才列替代補分方式及原因。", "結構性洞察呈現當月審計重點；報告用語統一為「導師」。"]),
      howTo: "會員關懷儀表板使用最新已發布分析；案件狀態變更後，重新產出並確認分析即可更新。",
      impact: "官方到期日與燈號計分不變；舊週期結案不影響下一次續約提醒。"
    }),
    Object.freeze({
      version: "1.8.6", publishedAt: "2026-09-18", title: "訪談文件套用中心區公版", level: "normal",
      audience: "副主席、會員委員與系統管理員",
      changes: Object.freeze(["新會員、轉換行業別、期中、續約與離會訪談 Word，改用中心區公版填入訪談內容。", "已保存舊版 Word 的案件，包含回饋中、投票中及已結案，副主席與 Admin 可另下載公版副本；原附件與流程紀錄保留。"]),
      howTo: "新訪談依原流程產生 Word；舊版文件可在案件工作台或結案頁點「產生中心區公版副本」。",
      impact: "副本標示待核對；缺漏資料不猜補，請對照原件後提交。已使用公版的文件不顯示副本按鈕。"
    }),
    Object.freeze({
      version: "1.8.5", publishedAt: "2026-09-15", title: "信用證申請表下載與流程說明", level: "normal",
      audience: "副主席、會員委員與系統管理員",
      changes: Object.freeze(["常用連結新增信用證申請表 PDF 下載、資格條件與申請流程，離會訪談及交接教學也有捷徑。", "離會前向中心區申請，繳交申請表與佐證並辦理離會手續；由執董判定，核准後中心區回覆正式文件。"]),
      howTo: "開啟「常用連結」的「信用證申請表下載」，或從離會訪談內部追蹤區進入。",
      impact: "表單為 2021.06 版；表單的 15 天前與 V9.1 的兩週前期限並列，請向中心區確認適用版本與期限。系統不自動核准。"
    }),
    Object.freeze({
      version: "1.8.4", publishedAt: "2026-09-15", title: "修正點名未勾選時漏列缺席", level: "normal",
      audience: "副主席、會員委員與系統管理員",
      changes: Object.freeze(["未完成會員簡報且沒有代理的人，包含整列全部未勾選，會列入本週缺席與公告累計。", "點名表補上判定說明，補勾完成簡報或代理後，預覽會即時更新。"]),
      howTo: "重新整理每週點名頁，核對缺席名單及累計，再完成委員與副主席確認。已鎖定的週次如需更正，請先重新開啟。",
      impact: "保留已確認的歷史公告快照；正式出缺席仍以 PALMS 為準。"
    }),
    Object.freeze({
      version: "1.8.3", publishedAt: "2026-09-14", title: "修正未完成工作無法刪除", level: "normal",
      audience: "副主席與系統管理員",
      changes: Object.freeze(["修正新建或未完成工作因指派歷程保護而刪除失敗的問題。", "刪除工作後仍保留原有指派歷程；已結案案件持續受保護。"]),
      howTo: "在工作總覽找到誤建工作，點「編輯」後選「刪除工作」，確認後即可移除。",
      impact: "保留歷程內容、操作人與時間；已結案案件無法刪除。"
    }),
    Object.freeze({
      version: "1.8.2", publishedAt: "2026-09-12", title: "訪談表單直接選擇培訓場次", level: "normal",
      audience: "副主席、會員委員與系統管理員",
      changes: Object.freeze(["新會員的 MSP 上／下與交流座談會、續約訪談的 MSP 日期，可從官方場次選單直接帶入。", "草稿保存所選場次；官方改期或暫未列出時提示確認，仍保留手動填日期。"]),
      howTo: "在新會員或續約訪談的培訓區選擇官方場次，日期會自動填好，並隨草稿保存。",
      impact: "選課用於訪談安排，不等於完成報名或培訓；正式 Word 仍依原表單輸出日期。"
    }),
    Object.freeze({
      version: "1.8.1", publishedAt: "2026-09-12", title: "課程與夥伴名錄移至資源區", level: "normal",
      audience: "副主席、會員委員與系統管理員",
      changes: Object.freeze(["將培訓課程查詢與夥伴名錄移到資源區，首頁與各頁主選單同步調整。"]),
      howTo: "展開主選單，在下方資源區直接開啟「培訓課程查詢」或「夥伴名錄」。",
      impact: "調整入口分類，原有查詢功能與使用權限維持一致。"
    }),
    Object.freeze({
      version: "1.8.0", publishedAt: "2026-09-12", title: "培訓課程查詢與官方課表同步", level: "normal",
      audience: "副主席、會員委員與系統管理員",
      changes: Object.freeze([
        "新增培訓課程查詢，可搜尋課名，快速切換本月、下月、未來 12 個月及今年／明年全年。",
        "支援指定月份與自訂起訖日期，搜尋會保留所選期間。",
        "官方課表每日同步今年與明年，保留課程異動前後資訊；副主席與 Admin 可立即更新。"
      ]),
      howTo: "從主選單開啟「培訓課程查詢」，輸入課名並選擇期間。點官方課程詳情查看地點、資格及報名資訊。",
      impact: "課表不代表已報名或完成培訓。同步失敗保留原資料；官方暫未列出的場次標示待確認。"
    }),
    Object.freeze({
      version: "1.7.5", publishedAt: "2026-09-12", title: "點名歷史按年月輕鬆查找", level: "normal",
      audience: "副主席、會員委員與系統管理員",
      changes: Object.freeze([
        "常用選單保留最近 8 個已保存週次，較早紀錄可按年份、月份查找。",
        "新增「回到本週」，歷史紀錄仍完整保留，草稿與已確認狀態清楚標示。",
        "修正較早週次無法載入的問題，切換前會先保存編輯中的草稿。"
      ]),
      howTo: "進入每週點名與出席公告，使用最近週次選單；查找更早日期時按「查歷史」，選擇年份、月份及該月週次。",
      impact: "改善查找與切換操作，保留既有點名紀錄、確認權限及 PALMS 計分規則。"
    }),
    Object.freeze({
      version: "1.7.4", publishedAt: "2026-09-12", title: "查看夥伴每月互動歷程", level: "normal",
      audience: "副主席、會員委員與系統管理員",
      changes: Object.freeze([
        "夥伴個人資料加入互動歷程，可按月份查看一對一、給出引薦及收到引薦的對象。",
        "按審計週報展開登錄明細，清楚顯示已匯入週次、缺週及最近匯入時間。",
        "缺資料與讀取失敗不視為零互動；一對一包含雙方登錄，週報日期不代表實際會面日期。"
      ]),
      howTo: "開啟夥伴名錄，點選會員姓名，再切換到「互動歷程」選擇月份與類型。",
      impact: "歷程依已匯入的審計週報提供，沒有即時更新或成交金額；PALMS 分數與正式會員資料維持原有規則。"
    }),
    Object.freeze({
      version: "1.7.3", publishedAt: "2026-09-11", title: "地基常用操作排在前面", level: "normal",
      audience: "副主席與會員委員",
      changes: Object.freeze([
        "「查看歷程」移到記錄與調整操作之後、「刪除地基」之前。",
        "追蹤頁與續約訪談的按鈕順序同步，常用操作更容易找到。"
      ]),
      howTo: "展開「各期進度與操作」，即可依新順序使用按鈕。",
      impact: "調整按鈕排列，各角色可用的功能與紀錄保持原有規則。"
    }),
    Object.freeze({
      version: "1.7.2", publishedAt: "2026-09-11", title: "地基歷程改為清楚的中文變更明細", level: "normal",
      audience: "副主席與會員委員",
      changes: Object.freeze([
        "調整歷程只列有變動的中文欄位與前後內容，移除原始資料及內部代碼。",
        "地基結束日與表單一致，顯示包含當日在內的日期。",
        "只有工作坊確認受改期影響時才提示重新核對，並保留原確認內容供查閱。"
      ]),
      howTo: "在續約地基追蹤或續約訪談內開啟「查看歷程」，再展開「查看變更明細」。",
      impact: "歷程更容易閱讀，原有調整原因、操作人、時間及稽核紀錄繼續保留。"
    }),
    Object.freeze({
      version: "1.7.1", publishedAt: "2026-09-11", title: "續約地基操作區移除教學干擾", level: "normal",
      audience: "副主席與會員委員",
      changes: Object.freeze([
        "移除卡片、表單及歷程內的教學按鈕，所有說明統一到右上角「操作教學」。",
        "功能按鈕直接開啟對應視窗，不再自動播放教學；首次進入新頁面的導覽仍保留。",
        "複製提醒文字移到姓名旁，一次整理這位夥伴全部可查閱地基、期限與進度。"
      ]),
      howTo: "展開各期進度與操作，直接點選所需功能；需要說明時再主動開啟教學。",
      impact: "調整教學入口與觸發方式，既有追蹤資料、權限及保存流程維持原有規則。"
    }),
    Object.freeze({
      version: "1.7.0", publishedAt: "2026-09-11", title: "夥伴多選、會議名單匯出與大表格", level: "normal",
      audience: "副主席、會員委員與系統管理員",
      changes: Object.freeze([
        "搜尋改為多選下拉名單，點選加入、標籤移除，取消重複的專業別選單。",
        "預設顯示姓名、一對一、提供與收到引薦、來賓、培訓及成交；其餘欄位需要時自行勾選。",
        "可複製目前文字名單或匯出分頁圖片，附期間及篩選條件；篩選區可收合，表格可展開成大畫面。",
        "夥伴名錄與續約地基追蹤改為一致的紅色頁首，與系統其他功能保持相同風格。"
      ]),
      howTo: "進入夥伴名錄，設定篩選後，可收合篩選區，或按展開表格、複製文字名單、匯出表格圖片。",
      impact: "只更新查閱與匯出操作，不修改正式資料或計分，不自動發送群組訊息；新版首次使用套用新的預設欄位。"
    }),
    Object.freeze({
      version: "1.6.0",
      publishedAt: "2026-09-11",
      title: "夥伴名錄：自選欄位、單月查詢與自由排序",
      level: "normal",
      audience: "副主席、會員委員與系統管理員",
      changes: Object.freeze([
        "新增夥伴名錄，集中查看姓名、專業別、會籍及活動數據，點姓名可看個人詳情。",
        "可選單月、半年或一年 PALMS，自行勾選欄位，並依一對一、引薦、到期日等升降冪排列。",
        "支援姓名、專業別、到期區間及活動數值篩選；單月隨最新匯入版本更新，缺資料不當成零。"
      ]),
      howTo: "從主選單「夥伴名錄」進入；展開「進階篩選與自選欄位」可勾選顯示內容。",
      impact: "會籍與名單採目前生效快照，單月活動另標期間；未加入電話、Email 或公司欄位。"
    }),
    Object.freeze({
      version: "1.5.0",
      publishedAt: "2026-09-09",
      title: "副主席交接教學全面改版，從工作心智圖進入完整實務",
      level: "normal",
      audience: "副主席與系統管理員",
      changes: Object.freeze([
        "原副主席教學整合為 22 個完整主題，保留 321A、訪談判斷、工作步驟與歷任參考講稿。",
        "七組互動工作心智圖可逐層展開，搭配全文搜尋、小節捷徑與閱讀紀錄，快速找到需要的做法。",
        "沿用工作台的左側主選單、上方功能區與品牌配色，手機也能開啟選單與閱讀完整內容。"
      ]),
      howTo: "從工作台左側「交接與學習 → 副主席交接教學」，或首頁的「交接與學習」卡片進入。",
      impact: "首頁學習卡同步新版已讀紀錄；原課程紀錄保留，閱讀完成不會改動會員資料、案件或交接驗收。"
    }),
    Object.freeze({
      version: "1.4.0",
      publishedAt: "2026-09-08",
      title: "系統更新獨立成頁，快速查找歷史改動",
      level: "normal",
      audience: "副主席、會員委員與系統管理員",
      changes: Object.freeze([
        "系統設定只保留目前版本與更新入口，完整紀錄移至獨立的「系統更新」頁。",
        "先顯示最近 10 個版本；最新版本展開，舊版本可點開，按「載入更多」繼續閱讀。",
        "搜尋功能可查全部歷史的版本、日期與內容，例如地基、月會或投票。"
      ]),
      howTo: "從主選單「系統更新」、設定頁「查看更新紀錄」，或首頁版本摘要的「查看完整更新紀錄」進入。",
      impact: "首頁仍顯示最新版本摘要與 NEW 提示；閱讀歷史不會修改案件或會員資料。"
    }),
    Object.freeze({
      version: "1.3.3",
      publishedAt: "2026-09-08",
      title: "主選單閃白修正與地基表單深入教學",
      level: "normal",
      changes: Object.freeze([
        "修正主選單開啟後，滑鼠移到右側遮罩會變白遮住頁面的問題。",
        "新增、調整與追蹤紀錄表單加入逐步教學，依當前欄位與動作說明操作、必填原因及保存結果。",
        "每項地基加入按鈕操作教學，涵蓋歷程、提醒、複製、修改、刪除與復原；教學結束保留未保存輸入。"
      ]),
      impact: "可從表單內的教學按鈕重看，手機亦適用；教學不會代填、保存或確認地基。"
    }),
    Object.freeze({
      version: "1.3.2",
      publishedAt: "2026-09-08",
      title: "月會不關懷結案與地基操作教學",
      level: "normal",
      changes: Object.freeze([
        "期中及特定會員關懷可選擇不安排關懷，保存決議後不再因缺少委員或日期而卡住月會結案。",
        "首頁及主選單導覽加入續約地基追蹤，追蹤頁補齊多項設定、週期、確認、提醒、日期修正及刪除復原教學。",
        "月會與期中／續約訪談教學同步說明地基摘要與後續操作。"
      ]),
      impact: "重新整理後可使用。月會不關懷決議只適用本次會議，已有工作與會員資格不會自動變更。"
    }),
    Object.freeze({
      version: "1.3.1",
      publishedAt: "2026-09-08",
      title: "地基起算日修正與刪除",
      level: "normal",
      changes: Object.freeze([
        "副主席可修正已建立地基的起算日；系統重新安排期間，保留原紀錄供核對。",
        "每項地基可刪除，並從已刪除清單復原；不影響同會員其他地基。",
        "工作總覽地基追蹤移至待處理案件清單下方。"
      ]),
      impact: "期間改變的工作坊須重新確認；教學待試用確認後更新。"
    }),
    Object.freeze({
      version: "1.3.0",
      publishedAt: "2026-09-08",
      title: "多元地基與會員集中追蹤",
      level: "normal",
      changes: Object.freeze([
        "來賓、培訓積分及工作坊可設定會籍或指定期間累計，或每月、每三個月、半年、每年與自訂月數目標。",
        "同會員多項地基集中在一張卡，首頁與訪談先看當期進度，再展開各期紀錄。",
        "培訓採 PALMS 教育單位，工作坊仍由副主席核對；既有地基與各自歷程保留。"
      ]),
      impact: "改善項目與補充說明可留白。教學待試用確認後更新。"
    }),
    Object.freeze({
      version: "1.2.1",
      publishedAt: "2026-09-07",
      title: "地基設定簡化與首頁位置調整",
      level: "normal",
      changes: Object.freeze([
        "設定來賓或工作坊地基後，改善項目與完成標準可留白，系統依類型及目標產生；議定依據與備註改為選填。",
        "同會員可儲存後接著新增下一項，沿用會員、日期與追蹤人，各項獨立追蹤。",
        "首頁地基追蹤移到我的工作區塊上方。"
      ]),
      impact: "既有地基紀錄保留；其他人工條件仍需填寫具體完成標準。教學待試用確認後更新。"
    }),
    Object.freeze({
      version: "1.2.0",
      publishedAt: "2026-09-07",
      title: "續約地基逐期追蹤",
      level: "normal",
      changes: Object.freeze([
        "在會員續約訪談內設定地基：每月來賓、從續約日起每 3 個月工作坊，或下次續約前的累計來賓目標。",
        "使用系統前已有地基的會員，可由副主席在追蹤頁直接補登原約定，沿用原起算日持續追蹤。",
        "工作總覽持續顯示各期目前進度與目標，月會及期中／期末訪談帶入相同追蹤。",
        "工作坊由副主席逐期確認；提醒日期、方式、會員回覆與調整歷程保留供交接。"
      ]),
      impact: "來賓以正式 PALMS 的相符期間核對，缺資料明確標示；工作坊本期完成後，下期重新提醒。會員資格及正式處置仍由人工確認。"
    }),
    Object.freeze({
      version: "1.1.3",
      publishedAt: "2026-09-07",
      title: "操作教學重新開啟修正",
      level: "normal",
      changes: Object.freeze([
        "略過、中斷或完成導覽後，點選頁面的「操作教學」會正常開啟教學中心。",
        "教學中心會顯示當前進度，可繼續中斷位置，或將已略過的導覽從第 1 步重新開始。"
      ]),
      impact: "只修正操作教學入口，不會清除已保存的導覽進度，也不修改會員資料、案件、權限、投票或 BNI 分析結果。"
    }),
    Object.freeze({
      version: "1.1.2",
      publishedAt: "2026-09-06",
      title: "手機登入欄位縮放修正",
      level: "normal",
      changes: Object.freeze([
        "iPhone 點選帳號、密碼或委員姓名時，頁面不會再被瀏覽器突然放大或左右偏移。",
        "登入欄位與按鈕保留舒適的觸控高度，並維持使用者需要時可自行縮放頁面。"
      ]),
      impact: "只調整登入頁的手機操作尺寸，不修改帳密、登入驗證、角色權限、會員資料或其他正式資料。"
    }),
    Object.freeze({
      version: "1.1.1",
      publishedAt: "2026-09-06",
      title: "操作導覽版面、流程與換屆校正",
      level: "normal",
      changes: Object.freeze([
        "更多選單改用固定尺寸圖示，按鈕與頂部進度線都會完整收在教學卡內；點擊教學卡空白處即可收起選單。",
        "完成第一次全站導覽後會直接回到可操作的工作總覽；同一角色續任不重播，換成另一角色時只介紹新角色差異並沿用共同頁面的完成紀錄。",
        "逐頁檢查並改用完整報告、表單區段與功能卡框選，不再以孤立數字、文字框或細進度線代替整個工作區。",
        "手機版會自動避開底部教學面板，側欄後段、通知面板及固定操作列都能完整聚焦。"
      ]),
      impact: "只修正操作教學的顯示、流程與本機觀看進度，不修改會員資料、任期、案件、權限、投票、附件、LINE／Email 發送或 BNI 計分結果。"
    }),
    Object.freeze({
      version: "1.1.0",
      publishedAt: "2026-09-05",
      title: "全站逐頁系統操作導覽",
      level: "important",
      changes: Object.freeze([
        "副主席與會員委員第一次登入時，會先認識各自可用的工作選單、頁首工具與首頁儀表板；兩種角色的內容與步驟完全分開。",
        "第一次進入案件、關懷、例會、訪談表單、通知、資源、設定或課程頁時，會自動出現該頁完整操作導覽，之後也可由頁首問號隨時重看。",
        "導覽採聚焦遮罩、桌面教學卡與手機底部面板，只說明操作而不代按送出、發布、投票、下載、刪除或結案。",
        "Admin 完全不載入操作導覽；免登入回饋與投票頁則只提供當次填寫所需的精簡教學。"
      ]),
      impact: "只新增介面教學與個人裝置上的觀看進度，不修改會員資料、案件、權限、投票、附件、LINE／Email 發送或 BNI 計分結果。"
    }),
    Object.freeze({
      version: "1.0.26",
      publishedAt: "2026-09-05",
      title: "首頁資訊聚焦與案件階段摘要校正",
      level: "normal",
      changes: Object.freeze([
        "最新會員狀態移到公告欄正下方，公告、會員燈號與本月關注事項可以連續查看。",
        "首頁移除重複的本月工作節點、未接正式資料的例會準備，以及與既有數字重複的案件階段摘要。",
        "會員概況與優先案件保留為主要工作入口；每月資料更新移到優先案件後方，交接與學習留在頁面後段。",
        "案件中心的五階段數字只統計需要正式訪談表的案件，一般關懷仍完整保留在全部工作中。"
      ]),
      impact: "本次只調整首頁資訊層級與案件階段顯示，不修改會員資料、案件紀錄、權限、投票、附件或 BNI 計分結果。"
    }),
    Object.freeze({
      version: "1.0.25",
      publishedAt: "2026-09-04",
      title: "委員任期只由 Admin 換屆工具寫入",
      level: "normal",
      changes: Object.freeze([
        "副主席、會員委員與 Admin 的一般登入工作階段仍可讀取現任名單，但不能再直接新增、修改或刪除委員任期。",
        "下一屆名單仍由 Admin 在年度換屆頁預覽、排定或取消，生效日到達後由受保護的後端函式一次切換。",
        "正常登入、姓名選擇、投票資格與換屆待指派流程均維持原操作，不增加日常按鈕。"
      ]),
      impact: "本次只收回未被正常畫面使用的資料庫直寫權限，不修改任何現任或歷史任期、案件、工作及交接紀錄。"
    }),
    Object.freeze({
      version: "1.0.24",
      publishedAt: "2026-09-04",
      title: "全系統日期時間統一為台北時間",
      level: "important",
      changes: Object.freeze([
        "任期、權限、換屆、截止日、排程與每月切換統一使用台北日期，不再受裝置或伺服器時區影響。",
        "表單預設時間、到期倒數、投票截止、歷程顯示與下載檔名日期，統一依台北時間產生。",
        "10/1 換屆會在台北午夜切換；資料庫中的精確時間仍安全保留為 UTC，再於畫面轉成台北時間。"
      ]),
      impact: "不改寫任何舊案件、任期、指派、投票、Word 或分析快照，也不變更 BNI 計分與燈號規則。"
    }),
    Object.freeze({
      version: "1.0.23",
      publishedAt: "2026-09-04",
      title: "委員群可隨時呼叫最新工作進度",
      level: "important",
      changes: Object.freeze([
        "在正式會員委員會群完整輸入「委員會進度」，會員委員秘書Bot會即時整理所有未完成工作並 @所有人。",
        "回覆使用 LINE Reply，不計入月訊息額度；每次呼叫都重新讀取最新案件、主責、陪訪、期限與流程階段。",
        "只有已核對的正式委員群及完整相同指令會觸發；一般聊天、其他群組與部分關鍵字不會自動回覆。",
        "常態通知頁原 Push 按鈕保留為備援，並明確標示會計入 LINE 額度。"
      ]),
      impact: "正式委員群內任何成員都可使用此固定指令；系統不保存指令全文、LINE 使用者 ID 或 replyToken。"
    }),
    Object.freeze({
      version: "1.0.22",
      publishedAt: "2026-09-04",
      title: "年度換屆預排與歷史保護",
      level: "important",
      changes: Object.freeze([
        "Admin 可在系統設定提前排好下一屆副主席、會員委員及自動生效日，生效前不更動目前名單。",
        "生效時留任且角色不變者的未完成工作維持原指派；含卸任或轉任人員的工作才集中顯示為「換屆待指派」。",
        "新任副主席可在首頁一次完成待交接工作的主責與陪訪指派，平時沒有待辦時不顯示額外按鈕。",
        "已結案案件鎖定為唯讀，保留當時主責、陪訪、結案確認人、回饋、投票及指派歷程。"
      ]),
      impact: "本次上線只提供換屆排程工具，不會自動建立 10/1 名單或改派目前工作；須由 Admin 明確排定後才會在指定日期生效。"
    }),
    Object.freeze({
      version: "1.0.21",
      publishedAt: "2026-09-04",
      title: "月會不續約與結案後更正",
      level: "important",
      changes: Object.freeze([
        "續約追蹤卡新增「本次月會決議」，會中已確認不續約時，可選擇「確認不續約（不建立工作）」。",
        "標記後不需填追蹤委員或排定日期，可正常儲存與完成月會結案。",
        "不續約決議與選填備註會保留於月會紀錄及 Word；其他輔導與關懷項目仍需完成原有分工。",
        "若結案後會員改為續約，可追加含原因、操作者、時間與新排程的更正；原決議仍保留。"
      ]),
      impact: "不會解鎖或覆寫任何月會草稿，也不自動變更會員主檔、離會狀態、BNI 計分或燈號。"
    }),
    Object.freeze({
      version: "1.0.20",
      publishedAt: "2026-09-04",
      title: "交流群提醒改為回覆驅動省額度",
      level: "important",
      changes: Object.freeze([
        "每週例會與月底 Key-in 提醒會在最晚送達時間前 12 小時等待交流群新訊息，命中後由副主席秘書Bot免費 Reply 並 @所有人。",
        "12 小時未命中時不再耗額度推播整個交流群，只通知副主席秘書Bot的全部好友，請副主席或管理者人工貼出。",
        "好友通知分成操作說明與原提醒兩則，原提醒可直接長按複製；工作台也可複製並記錄已人工貼出。"
      ]),
      impact: "不保存好友 LINE ID、群組聊天內容或 replyToken；會員委員會提醒與工作摘要仍由會員委員秘書Bot照原方式推播。"
    }),
    Object.freeze({
      version: "1.0.19",
      publishedAt: "2026-08-31",
      title: "月末預備不再提前切換儀表板",
      level: "important",
      changes: Object.freeze([
        "8 月正式儀表板會繼續使用 7 月完整資料，不會被 8 月 31 日提前準備的新資料蓋掉。",
        "月末仍可上傳、審視與發佈下期快照；畫面會標示預備狀態與生效日。",
        "下期快照只會在台北時間每月 1 日自動成為正式資料，會員儀表板與 AI 查詢使用相同規則。"
      ]),
      impact: "7 月來源、8 月月會與所有已發佈版本都完整保留；本次只修正生效指標，不覆寫歷史資料。"
    }),
    Object.freeze({
      version: "1.0.18",
      publishedAt: "2026-08-31",
      title: "期中關懷未完成會跨月保留",
      level: "important",
      changes: Object.freeze([
        "同一會籍週期的期中關懷只要尚未完成，超過原到點月份後仍會每月持續顯示。",
        "跨月關懷沿用同一案件，不會重複開案；完成後才從後續期中清單移除。",
        "月末若官方報表已完整出齊，可提前驗收當月四類資料並產出分析。"
      ]),
      impact: "不修改 BNI 計分、燈號或既有案件內容；舊會籍週期任務不會帶入復會新週期。"
    }),
    Object.freeze({
      version: "1.0.17",
      publishedAt: "2026-08-31",
      title: "複製文案即可推進案件階段",
      level: "important",
      changes: Object.freeze([
        "複製三長群文案成功後，系統會保存完成紀錄並立即解鎖董事顧問確認。",
        "董顧同意後，複製正式公告文案可改由副主席人工貼到公告群，不消耗 LINE Push 額度。",
        "人工複製與 Bot 發送具有相同階段效果；公告完成紀錄保存後即可結案。"
      ]),
      impact: "舊版已複製但未保存階段的案件，請在新版重新按一次複製；系統不會自行猜測或改寫既有案件內容。"
    }),
    Object.freeze({
      version: "1.0.16",
      publishedAt: "2026-08-31",
      title: "修正董顧確認跳回尚未回覆",
      level: "important",
      changes: Object.freeze([
        "三長群步驟會等 Supabase 保存成功後才解鎖董事顧問確認，不會在背景同步期間提早開放。",
        "董顧確認改為獨立保存；成功後才更新畫面，失敗或版本衝突會直接顯示原因。",
        "結案按鈕旁會說明目前還缺董顧確認、正式公告，或已可直接結案。"
      ]),
      impact: "不修改既有案件、回饋、票數、Word 或公告；先前未成功保存的董顧狀態需在新版案件頁重新選擇並保存。"
    }),
    Object.freeze({
      version: "1.0.15",
      publishedAt: "2026-08-31",
      title: "新增繳費後協助群文稿",
      level: "normal",
      changes: Object.freeze([
        "文稿範本新增「繳費後協助群開場與訪談邀約」，對應申請表與繳費完成後的作業。",
        "可分別複製「＠ 新會員並自我介紹」與「邀約線上入會訪談」兩段文字。",
        "自我介紹會自動套用當屆副主席的姓名與行業別；缺資料時會提醒先確認名單。"
      ]),
      impact: "系統不會自動發送 LINE，也不讀取或修改新會員案件、申請表、繳費、投票與 Word 資料。"
    }),
    Object.freeze({
      version: "1.0.14",
      publishedAt: "2026-08-29",
      title: "測試群圖卡可改發正式群",
      level: "important",
      changes: Object.freeze([
        "回饋或投票圖卡先在測試群確認無誤後，副主席可直接按「改發正式群並複製新文案」。",
        "改發後請把新文案原樣貼到正式群；Bot 回覆正式圖卡後，流程才會最終鎖定。",
        "測試群舊連結會失效，避免兩個入口並存；已收到的回饋或票數會完整保留。"
      ]),
      impact: "只新增測試群轉正式群的單向發布流程；不刪除或改寫既有正式案件、回饋、票數、Word 與結案紀錄。"
    }),
    Object.freeze({
      version: "1.0.13",
      publishedAt: "2026-08-28",
      title: "LINE 免登入委員回饋",
      level: "important",
      changes: Object.freeze([
        "案件保存訪談 Word 後，可按「啟動回饋流程並複製文案」，再把完整文字貼到會員委員會測試群或正式群；Bot會免費回覆 @所有人與回饋圖卡。",
        "委員從圖卡開啟後不必登入或綁定 LINE，選擇自己的姓名並送出，內容會直接同步本案正式回饋。",
        "回饋頁一打開就能看見目前所有委員內容，不需要先送出自己的回饋；頁面也會自動更新。",
        "送出後可直接分享或複製回 LINE 群組，保留大家接續閱讀與討論的習慣。"
      ]),
      impact: "測試群只改變圖卡發布位置，仍寫入同一正式案件；既有回饋、投票、具名票向、結果圖、Word 與結案紀錄均不修改。"
    }),
    Object.freeze({
      version: "1.0.12",
      publishedAt: "2026-08-28",
      title: "正式投票可選測試群發布",
      level: "important",
      changes: Object.freeze([
        "正式案件按「啟動投票流程並複製文案」前，可選擇將圖卡發布到會員委員會測試群或正式群；預設仍是正式群。",
        "選擇測試群時會再次警告：群組只代表圖卡發布位置，委員送出的票仍會直接寫入該正式案件並影響決議與結案。",
        "Bot 只會在本次選定的群組回覆完整相符的文案；把同一文案貼到另一個群組不會產生圖卡。",
        "LINE Bot 與群組管理改為每個用途只顯示一列，以測試群／正式群下拉選單切換查看。"
      ]),
      impact: "獨立 LINE 投票測試器仍維持退場；不建立測試票、不改寫既有正式案件、票數、回饋、Word 或結案紀錄。"
    }),
    Object.freeze({
      version: "1.0.11",
      publishedAt: "2026-08-28",
      title: "LINE 投票測試器已退場",
      level: "normal",
      changes: Object.freeze([
        "正式 LINE 投票已完成驗收，系統設定不再顯示獨立投票測試器。",
        "舊測試呼喚與測試連結不再產生圖卡或接受投票。",
        "日後請從正式案件按「啟動投票流程並複製文案」，再貼到已指定的會員委員會正式群。"
      ]),
      impact: "正式案件、正式票、具名票向、結果圖、回饋、Word 與結案紀錄均不受影響。"
    }),
    Object.freeze({
      version: "1.0.10",
      publishedAt: "2026-08-28",
      title: "投票結果圖與副主席具名票向",
      level: "important",
      changes: Object.freeze([
        "正式投票形成通過或不通過決議後，副主席可直接下載 PNG 結果圖傳給三長群或董事顧問。",
        "結果圖包含案件、同意／不同意票數與比例、投票基數、參與門檻及未投人數，不列投票者姓名。",
        "副主席可在進行中案件查看每位委員投了什麼；結案後也能從結案資料頁再次查閱並重新下載結果圖。",
        "一般會員委員仍看得到整體統計與誰已投，但系統不再向其裝置回傳其他人的同意或不同意。"
      ]),
      impact: "既有正式票、資格快照、回饋、Word 與結案紀錄均保留；本次只增加結果圖、具名查閱及更嚴格的票向權限。"
    }),
    Object.freeze({
      version: "1.0.9",
      publishedAt: "2026-08-28",
      title: "LINE 免登入投票與獨立測試器",
      level: "important",
      changes: Object.freeze([
        "正式案件改為按「啟動投票流程並複製文案」，將完整文字貼到委員會正式群後，由會員委員秘書Bot免費回覆 @所有人與投票圖卡。",
        "委員從圖卡進入免登入投票頁，自行選擇姓名及同意／不同意；系統仍限制資格快照、迴避、截止時間與每人一票。",
        "系統設定新增獨立 LINE 投票測試器，可借用既有會員資料驗證測試群，不建立正式案件、不產生 Word，也不寫入正式票數。",
        "會員委員會的測試群與正式群可同時啟用；一般開票不再使用每月 Push 訊息額度。"
      ]),
      impact: "既有正式案件、回饋、投票與 Word 均保留；新流程只有在 Bot 成功回覆圖卡後才開放收票。"
    }),
    Object.freeze({
      version: "1.0.8",
      publishedAt: "2026-08-28",
      title: "複製投票通知也可開放投票",
      level: "important",
      changes: Object.freeze([
        "開票後可直接按「複製投票通知並開放」，不再強制先由會員委員秘書Bot發送。",
        "複製成功後會保存操作人、時間與投票截止版本，委員可立即進入系統投票。",
        "畫面會明確提醒副主席將文字人工貼到會員委員會群；不會把複製誤標為 LINE OA 已送達。",
        "若修改投票截止時間，必須依新時間重新複製或發送通知。"
      ]),
      impact: "不改動既有投票、資格快照、回饋或 LINE 送達紀錄；只新增開票通知的人工複製通道。"
    }),
    Object.freeze({
      version: "1.0.7",
      publishedAt: "2026-08-27",
      title: "新增當責信待寄中心",
      level: "important",
      changes: Object.freeze([
        "正式出席資料達門檻後，首頁提醒中心會通知副主席，並建立跨裝置待寄任務。",
        "缺席第 2、3、4 次及代理第 6、7、8、9 次各有對應草稿；每封都清楚顯示原因、次數與計算期間。",
        "缺席第 4 次與代理第 9 次直接產生開放行業別（專業類別）當責草稿，不設待核准狀態。",
        "副主席可複製主旨、內文或完整信件，再到正式信箱人工寄送並回系統留存寄發紀錄。"
      ]),
      impact: "系統不會自動寄信，也不會自動終止會員資格或開放專業類別；既有案件、訪談、投票、PALMS 與出席歷史均不修改。"
    }),
    Object.freeze({
      version: "1.0.6",
      publishedAt: "2026-08-26",
      title: "修正期中與離會訪談重試結案",
      level: "important",
      changes: Object.freeze([
        "修正 Supabase 暫時斷線後重試完成訪談，持續誤報「這項工作已在其他裝置更新」的問題。",
        "期中輔導與離會訪談改由伺服器依正式案件編號完成結案，不再用瀏覽器的舊版本覆寫整筆工作。",
        "Word 與案件階段已保存時可安全重試；重複操作只會確認同一案件完成，不會建立重複案件。"
      ]),
      impact: "保留既有訪談內容、Word、分工、排程及已完成資料；不修改回饋、投票、會員或 PALMS 資料。"
    }),
    Object.freeze({
      version: "1.0.5",
      publishedAt: "2026-08-18",
      title: "委員回饋通知改為正式 LINE OA",
      level: "important",
      changes: Object.freeze([
        "訪談 Word 保存後，可從案件流程直接將委員回饋通知發到已綁定的會員委員會正式群。",
        "正式訊息會真正 @所有人，並由系統帶入案件、訪談日期、主訪、陪訪及當期有效委員名單。",
        "送出前會顯示完整文案並再次確認；LINE 確認送達後才把案件標示為已通知。",
        "同一案件成功發送後會鎖定，避免雙擊、多人同時操作或重新整理造成重複通知。"
      ]),
      impact: "不重送既有已標示通知的歷史案件，不修改已完成回饋、投票、Word 或案件內容；自動驗證不會呼叫正式 LINE API。"
    }),
    Object.freeze({
      version: "1.0.4",
      publishedAt: "2026-08-18",
      title: "新增常用文稿範本",
      level: "normal",
      changes: Object.freeze([
        "側欄把文稿範本與常用連結收合在「常用資源」，避免主選單持續變長。",
        "新增群組使用說明、新會員訪談確認及續約訪談確認三份可複製公版。",
        "所有文稿都是固定文字，直接按下複製即可，不讀取案件、投票或訪談 Word。",
        "副主席可查看與複製；只有系統開發人員 Admin 能更新跨裝置正式公版。"
      ]),
      impact: "不發送 LINE、不保存會員回覆的身分證字號，也不讀取或修改案件、投票、Word 或會員資料。"
    }),
    Object.freeze({
      version: "1.0.3",
      publishedAt: "2026-08-11",
      title: "離會訪談改為純紀錄流程",
      level: "important",
      changes: Object.freeze([
        "離會訪談保存 Word 後直接結案，不進入委員回饋、投票、董事顧問確認或公告流程。",
        "已登記離會的會員仍可從歷史紀錄安排補訪；補訪不會恢復會員資格，也不會加入現任人數。",
        "表單新增清楚的營運改善摘要與後續優化行動欄位，供分會持續改善。",
        "結案資料頁只顯示離會訪談 Word、營運改善紀錄與案件歷程，不再出現決議區塊。"
      ]),
      impact: "不修改既有已完成案件、訪談 Word 或歷史資料；只修正後續離會訪談的流程限制與顯示。"
    }),
    Object.freeze({
      version: "1.0.2",
      publishedAt: "2026-08-10",
      title: "留言板跨裝置同步",
      level: "important",
      changes: Object.freeze([
        "修正電腦發布留言後，手機登入卻看不到內容的問題。",
        "留言改由 Supabase 保存；舊電腦留言會在原作者開啟新版首頁時安全搬移。",
        "同步失敗會保留輸入內容或本機備援，不再顯示成已成功保存。",
        "已結案清單不再顯示續約、期中或新會員訪談的舊排定階段。"
      ]),
      impact: "既有電腦留言不會刪除；案件、月會、訪談、附件、回饋、投票與會員資料均不受影響。"
    }),
    Object.freeze({
      version: "1.0.1",
      publishedAt: "2026-08-10",
      title: "修正月會紀錄載入",
      level: "important",
      changes: Object.freeze([
        "修正舊月會草稿引用已刪除案件時，整個月會頁面無法載入的問題。",
        "月會紀錄會先正常顯示；失效排程只標示待處理，不會自動復活已刪除案件。"
      ]),
      impact: "既有月會內容、案件、期中關懷、訪談草稿、附件、回饋與投票資料均保留。"
    }),
    Object.freeze({
      version: "1.0.0",
      publishedAt: "2026-08-10",
      title: "交接與委員會通知更新",
      level: "normal",
      changes: Object.freeze([
        "新增首頁版本更新入口，改版資訊不再占用工作提醒鈴鐺。",
        "新增每週會員委員會工作進度預覽，可確認排版後再發送 LINE。",
        "委員會通知會清楚顯示後台指定的正式群或測試群，降低誤發風險。"
      ]),
      impact: "本次更新不影響既有案件、期中關懷、訪談草稿、附件、回饋、投票或會員資料。"
    })
  ]);

  const latest = RELEASES[0];
  const session = window.FulianAuth?.getSession?.() || { role: "guest", name: "訪客" };
  const readKey = `fulian-release-notes-read-v1-${session.role}-${session.name}`;
  const $ = selector => document.querySelector(selector);

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>'"]/g, character => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      "'": "&#39;",
      '"': "&quot;"
    })[character]);
  }

  function formattedDate(value) {
    const [year, month, day] = String(value).split("-");
    return `${year}/${month}/${day}`;
  }

  function isLatestRead() {
    try {
      return localStorage.getItem(readKey) === latest.version;
    } catch {
      return false;
    }
  }

  function updateTrigger() {
    const trigger = $("#releaseNotesTrigger");
    if (!trigger) return;
    const unread = !isLatestRead();
    $("#releaseNotesVersion").textContent = `v${latest.version}`;
    $("#releaseNotesNew").hidden = !unread;
    trigger.classList.toggle("unread", unread);
    trigger.setAttribute("aria-label", `${unread ? "新版本：" : "查看"}系統更新 v${latest.version}`);
  }

  function markLatestRead() {
    try {
      localStorage.setItem(readKey, latest.version);
    } catch {}
    updateTrigger();
  }

  function releaseMarkup(release) {
    const current = release.version === latest.version;
    const levelLabel = current ? "最新版本" : release.level === "important" ? "重要更新" : "一般更新";
    return `
      <details class="release-history-item${current ? " current" : ""}"${current ? " open" : ""}>
        <summary>
          <span class="release-entry-meta"><b>v${escapeHtml(release.version)}</b><span>${escapeHtml(levelLabel)}</span><time datetime="${escapeHtml(release.publishedAt)}">${escapeHtml(formattedDate(release.publishedAt))}</time></span>
          <span class="release-entry-title">${escapeHtml(release.title)}</span>
        </summary>
        <div class="release-entry-body">
          ${release.audience ? `<p class="release-audience"><b>適用對象：</b>${escapeHtml(release.audience)}</p>` : ""}
          <ul>${release.changes.map(change => `<li>${escapeHtml(change)}</li>`).join("")}</ul>
          ${release.howTo ? `<p><b>怎麼使用：</b>${escapeHtml(release.howTo)}</p>` : ""}
          <p><b>使用提醒：</b>${escapeHtml(release.impact)}</p>
        </div>
      </details>`;
  }

  function openDialog() {
    const dialog = $("#releaseNotesDialog");
    if (!dialog) return;
    $("#releaseDialogVersion").textContent = `v${latest.version}`;
    $("#releaseDialogDate").textContent = formattedDate(latest.publishedAt);
    $("#releaseDialogTitle").textContent = latest.title;
    $("#releaseDialogChanges").innerHTML = latest.changes.map(change => `<li>${escapeHtml(change)}</li>`).join("");
    $("#releaseDialogImpact").textContent = latest.impact;
    const acknowledge = $("#acknowledgeRelease");
    acknowledge.textContent = isLatestRead() ? "關閉" : "我知道了";
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }

  function closeDialog() {
    const dialog = $("#releaseNotesDialog");
    if (!dialog) return;
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
  }

  function initDashboard() {
    const trigger = $("#releaseNotesTrigger");
    if (!trigger) return;
    updateTrigger();
    trigger.addEventListener("click", openDialog);
    $("#closeReleaseNotes")?.addEventListener("click", closeDialog);
    $("#acknowledgeRelease")?.addEventListener("click", () => {
      markLatestRead();
      closeDialog();
    });
    $("#releaseNotesDialog")?.addEventListener("click", event => {
      if (event.target === event.currentTarget) closeDialog();
    });
    if (latest.level === "important" && !isLatestRead()) openDialog();
  }

  function initCurrentVersion() {
    const version = $("#currentReleaseVersion");
    const date = $("#currentReleaseDate");
    if (version) version.textContent = `v${latest.version}`;
    if (date) {
      date.textContent = formattedDate(latest.publishedAt);
      date.setAttribute("datetime", latest.publishedAt);
    }
  }

  function initHistory() {
    const history = $("#releaseNotesHistory");
    if (!history) return;
    const search = $("#releaseSearch");
    const clear = $("#clearReleaseSearch");
    const more = $("#loadMoreReleases");
    const count = $("#releaseResultCount");
    const empty = $("#releaseEmpty");
    const acknowledge = $("#markReleaseRead");
    const pageSize = 10;
    let matches = RELEASES;
    let shown = 0;
    function appendPage() {
      const next = matches.slice(shown, shown + pageSize);
      history.insertAdjacentHTML("beforeend", next.map(releaseMarkup).join(""));
      shown += next.length;
      count.textContent = `已顯示 ${shown} / ${matches.length} 個版本`;
      empty.hidden = matches.length > 0;
      more.hidden = shown >= matches.length;
      if (more.hidden && document.activeElement === more) count.focus({ preventScroll: true });
    }
    function filter() {
      const query = search.value.trim().toLocaleLowerCase();
      matches = RELEASES.filter(release => [release.version, `v${release.version}`, release.publishedAt, formattedDate(release.publishedAt), release.title, ...release.changes, release.impact, release.audience, release.howTo].join(" ").toLocaleLowerCase().includes(query));
      shown = 0;
      history.innerHTML = "";
      clear.disabled = search.value.length === 0;
      appendPage();
    }
    function updateReadButton() {
      acknowledge.textContent = isLatestRead() ? "最新版本已讀" : "標記最新版本已讀";
      acknowledge.disabled = isLatestRead();
    }
    search.addEventListener("input", filter);
    clear.addEventListener("click", () => { search.value = ""; filter(); search.focus(); });
    more.addEventListener("click", appendPage);
    acknowledge.addEventListener("click", () => { markLatestRead(); updateReadButton(); });
    filter();
    updateReadButton();
  }

  function init() {
    initDashboard();
    initCurrentVersion();
    initHistory();
  }

  window.FulianReleaseNotes = Object.freeze({ releases: RELEASES, latest, isLatestRead, markLatestRead });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
