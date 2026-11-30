---
status: accepted
summary: 規格品質把關由 Jev 三題檢查改為 Codex 冷讀加主 session 主持的討論
---
# 規格品質把關由 Jev 改為 Codex 冷讀

system1 原本以 TypeSafe Jev 對每個條目打三題分數（single_condition、self_contained、testable），fail／unsure 時由 planner 自動重寫，最多 3 輪、最多 30 條；另以 Jev 改寫 subagent 的 model。2026-11-30 調查 pikachu（34 份規格）、handy-coach（20 份）、law（1 份）：幾乎每份都用滿 3 輪仍未收斂，confirmed 規格約 2/3 條目未通過仍被使用者放行，抽查的 fail 多為誤判；真正抓到問題（條目寫反、會被誤讀、漏寫實作決定）的是使用者另外做的冷讀 review。model 改寫找不到有效證據，且會覆寫使用者指定的 model。

決策：拿掉 Jev 檢查與 model 改寫，以及 30 條與 3 輪自動重寫兩個限制；planner 回報後，由主 session 以 ChatGPT 訂閱登入的 Codex（非 API）冷讀需求簡報與規格（只給這兩份），檢查偏離本意、無 context 者誤會、驗收條件模糊三件事。意見由主 session 主持討論（改簡報、重派 planner 或反駁），最多 5 輪，未同意者列在確認清單最上方交使用者決定。討論紀錄寫進規格 JSON，作為之後評估 Codex 效用的依據。保留 planner、submit_plan 的格式與程式檢查、confirm_plan；plugin 暫不改名。

考慮過的替代：保留 model 改寫（無證據、要付 TypeSafe 呼叫）、整個 system1 拿掉改 markdown 規格（失去 spec JSON 與 confirm 流程）、Codex 只列意見不討論、由 planner 自己和 Codex 來回（planner 沒有使用者原話，改不了簡報）。
