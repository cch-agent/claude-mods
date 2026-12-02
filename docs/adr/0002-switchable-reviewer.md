---
status: accepted
summary: 審查者可切換家別與計費方式；Jev 只在未指定 model 時選快／深檔位
---
# 審查者改為可切換，Jev 只用來選檔位

ADR 0001 把冷讀固定為 Codex（ChatGPT 訂閱）。使用者希望能以指令換成 Grok、Gemini 等，並選擇走訂閱額度或 API。決策：在 system1 內新增 `/reviewer` 指令與 `run_reviewer` 工具，冷讀與通用討論（架構討論、臨時 code review）共用同一個審查者設定；未設定時仍是 Codex 訂閱，冷讀的三項檢查、主 session 主持、最多 5 輪不變。

ADR 0001 拿掉的 Jev 用途是規格品質檢查與改寫 subagent 的 model，理由是沒有有效證據且會覆寫使用者指定。這裡的 Jev 只在使用者沒有指定審查者 model 時選「快」或「深」檔位，指定優先，失敗就用 CLI 預設，且只收到任務類型、目的、條目數、內容長度，所以不重現那兩個問題。

審查者只看內嵌在 prompt 的內容，在空的暫存目錄執行：實測 `agy --sandbox` 擋不住寫檔，plan mode 又會讓輸出缺少結論，各家 sandbox 無法當成一致的保證。代價是審查者不能自行翻 repo。

考慮過的替代：獨立 plugin（使用者選擇放進 system1）、主 session 用 Bash 組指令（key 隔離無法保證）、不可用時自動換家（會在未告知時把內容送給別家或產生 API 費用）、給 repo 副本。

後續決定（2026-12-02 使用者決定，取代「固定的 api 不詢問」）：規格固定的審查者（`checks.reviewer`）計費為 api、且該專案根目錄不在全域檔 `approved_api_projects` 時，執行前問一次；同意後寫入 `approved_api_projects` 再執行，其他答案、無法詢問或寫入失敗都不執行且 `checks.reviewer` 不變；已核准或固定為 sub 不問。改選＋api 與設定＋api 的行為不變（改選仍不寫核准）。另：內建審查者的登入探測判為未登入時，等 1500ms 重試一次（只限探測，審查執行仍不自動重試）。
