# my-mods 進度與決策

## 2026-12-09（決定：先關閉 system1，改走 Matt 流程）
- 使用者決定關閉 system1（`~/.claude/settings.json` 的 `system1@cch` 改為 false），改用 mattpocock-skills 的 `/grill-with-docs → /to-spec → /to-tickets → /implement`；之後 to-spec 若真的出現語意誤會，再考慮重開。
- 若重開，先做的設計改動（尚未實作，待 grill）：簡報「限制與決定」編號 D1…、requirement 加 `source` 欄位由 `submit_plan` 以程式檢查覆蓋；冷讀改為逐條 D 核對「這組條目是否等於這條決定」，第 2 輪後只重送偏離的 D；檢查（2）（3）限縮為「必須寫出兩種會導致不同實作的讀法」；單份規格設大小上限（約 80 條／30KB）。
- 依據：Matt plugin 1.3.1 的 `docs/engineering/to-tickets.md`、`implement.md`（垂直切片、一張 ticket 一個新 session、超過 100k tokens 就拆）；Anthropic best-practices（審查者要限定範圍，每次都必須成立的規則用 hook）。

## 2026-12-09（調查：run_reviewer 逾時原因）
- 全部對話紀錄去重後 66 次 `run_reviewer`：53 成功、7 缺結論行或輸出為空（審查者在 headless 想跑 `find`／`python3`／`flutter` 被拒）、4 次逾時 30 分鐘、2 次未登入。
- 4 次逾時全在 gogolo 同一 session（12/9 本地 01:19、01:51、01:52、09:24），3 次 grok、1 次 gemini。每次都在 Mac 進入 Idle Sleep 時發生（`pmset -g log`）；grok daemon log 記錄 `Stall check ran late - the process was not running`，延遲 886–980 秒，對上 Maintenance Sleep 的 905–995 秒，醒來後 `ECONNRESET`／`PING timed out` 重試。成功的 grok 冷讀本身要 7–18 分鐘（xhigh），一次睡眠就超過 30 分鐘。
- 同一回合送出的兩個 `run_reviewer` 是串行執行：第二個的 grok 在第一個結束後才啟動，總耗時 79 分鐘。
- 已修（system1 0.6.2，併回 main 並 push）：`execute` 在審查者 spawn 前另起獨立的 `caffeinate -i -t 1800`（秒數由 `TIMEOUT_MS` 算出），`finally` 以 `return()` 停止；起不來時審查照常。不用包住審查者 argv，避免砍 caffeinate 時審查者變孤兒。`claude plugin test system1` 762 pass。只擋閒置睡眠，闔蓋或手動睡眠仍會逾時。
- 未驗證：真實 runtime 中 `next()` 等待中呼叫 `return()` 是否確實結束程序（審查者本體的 `stop()` 用同一機制；`-t 1800` 為上限）。`awake.result` 提前關閉可能有未處理 rejection，與審查者串流相同，未觀察到問題，不處理。
- 未處理：同一回合多個 `run_reviewer` 串行執行；審查者 headless 想跑指令被拒而缺結論行（7 次）。

## 2026-12-08（system1：冷讀上限改 3 輪）
- 使用者決定：與審查者（其他 model）冷讀討論最多 3 輪（原 5 輪，取代 ADR 0001／0002 的「最多 5 輪」）；第 3 輪結束仍未同意，就停止討論，把雙方論點列出，直接進第 6 步問使用者。改動只在 `system1/hooks/prompts.ts` 第 5 步文字與對應測試；`claude plugin test system1` 758 pass。程式端沒有輪數上限檢查，上限完全靠 prompt。system1 升為 0.6.1，已併回 main 並 push；各專案執行 `/plugin marketplace update cch` 後才會用到新上限。

## 2026-12-02（system1：審查者可切換）
- 需求：以指令切換審查者（codex／grok／gemini）與訂閱或 API。決策見 `docs/adr/0002-switchable-reviewer.md`；簡報 `context/briefs/20261202-switchable-reviewer.md`。規格 `context/specs/20261202-0824-switchable-reviewer.json`（confirmed）。冷讀改由 grok（訂閱、grok-4.7 xhigh，使用者指示）跑滿 5 輪，仍有 8 條未同意（皆為測試組合缺口，雙方論點在規格 checks.cold_read 第 5 輪），使用者 2026-12-02 已確認規格（553 條，confirmed），8 條列為已知缺口（實作時已加測於 gaps.test.ts）。grok 單輪最長約 12.5 分鐘以上；prompt 約 118KB 時輸出自稱「規格中段被截斷」並自行補讀。
- 實測：grok、agy 的訂閱模式可用內嵌 prompt 完成冷讀格式；`agy --sandbox` 擋不住寫檔、plan mode 破壞輸出；grok API 模式沒有真 key，未驗證（假設；README 的 system1 段落同樣標示）；codex 當天額度用完，檔位參數未驗證。
- 實作完成（整合分支 `feat/switchable-reviewer-impl`，尚未併回、未 push）：本機 tickets T1–T8（`.scratch/switchable-reviewer/`，未進版控）。`claude plugin test system1` 758 pass，495 條 test 條目各恰一個測試。兩軸 code-review 無「高」，4 項「中」已修（設定檔讀不到不再當成不存在、失敗末段併入 stderr、寫 prompt 檔失敗附狀態表）。真機以 `--plugin-dir` 跑 `/reviewer` 正常（確認缺檔錯誤可辨識為 ENOENT）。
- 測試抓不到的部分：persistPin 前的中斷檢查無自動測試（測試環境無法在指定時機中斷 signal）；`run_reviewer` 真機只驗過 grok 訂閱（玩具規格冷讀 2 輪：Jev 選檔、固定、沿用皆正常），codex、gemini 與 API 模式未驗。
- 使用者 2026-12-02 決定：規格固定為 api 而專案未核准時問一次、同意後記住（取代規格 R37k、R49h 的「不問」，T9 已實作，規格檔未改）；個人全域預設改為 grok 訂閱（`~/.claude/reviewer.json`，程式內建預設仍為 codex）。
- 真機發現：grok 憑證過期時第一次 `grok models` 回未登入、背景約 0.7 秒換好；登入探測改為未登入等 1.5 秒重試一次。
- 併回時注意：主工作目錄的 README.md、plugin.json、marketplace.json 有未提交變更，與本分支重疊（內容已納入本分支）。

## 2026-11-30（system1：決定以 Codex 冷讀取代 Jev）
- 調查 pikachu／handy-coach／law 的規格紀錄：Jev 三題檢查價值低（3 輪重寫不收斂、confirmed 條目約 2/3 未通過仍放行、抽查 fail 多為誤判），model 改寫無證據。決策見 `docs/adr/0001-codex-cold-read-replaces-jev.md`；用語見 `GLOSSARY.md`。
- 需求簡報 `context/briefs/20261130-codex-cold-read.md`；規格 `context/specs/20261130-0857-codex-cold-read-replaces-jev.json`（68 條，2026-11-30 confirmed，base_commit c7cb9c9）。
- 實作完成（分支 `feat/codex-cold-read`，merge 15c9f2e，system1 0.5.0）：本機 tickets T1–T5（`.scratch/codex-cold-read/`，未進版控）由 sonnet 在 worktree 以 TDD 實作；兩軸 code-review 後修 3 點（SPEC_TAIL 殘留「不再提問」、R34 指令字面、verify_by／disposition enum 改單一來源）。`claude plugin test system1` 82 pass。
- 未做的 review 判斷題：handler 間「讀規格、找不到回錯」樣板重複、register.ts 職責偏多（約 430 行）。
- 測試指令更正：`claude plugin test system1`（repo 根目錄）可在本機執行；2026-10-24「本機無法執行」已過時（那是指 `bun test`）。
- 待辦：併回 main 並 push 後，各專案 `/plugin marketplace update cch` 更新 system1；`~/.claude/settings.json` 的 `TYPESAFE_API_KEY` 可由使用者自行移除；實際走一次冷讀流程驗證 SPEC_TAIL。
- 另一份簡報（實作前 opus subagent 與 Codex 討論架構）尚未寫；可行性已由下方 prototype 驗證。
- 已查證：codex-cli 0.172.0 以 ChatGPT 登入；`codex exec` 有 `-s read-only`、`--output-schema`、`-o`、`resume`；無 `mcp-server` 子指令。
- 2026-11-30 prototype（分支 `prototype/codex-arch-discussion`，README 有結論）：主 session 主持 opus subagent 與 Codex 討論架構可行且有價值，2 輪收斂。架構提案 `system1/prototype-arch-discuss/proposal.md`（在該分支）可直接作為冷讀規格的實作設計。
- 待修正（prototype 發現）：簡報限制 4「mod 無法執行外部程式」錯誤（register.ts 已用 `$.process.run`）；R45 每次重派 planner 輪數歸零，5 輪上限可被繞過，需使用者決定；`codex exec` 必加 `< /dev/null`。

## 2026-10-24（system1 0.4.1：planner 改收簡報路徑）
- 拆題第 3 步派 `system1:planner` 時，prompt 改為簡報檔路徑（`context/briefs/<檔名>.md`），planner 自己 Read 全文；重派附 spec_id，使用者新答案先併入簡報檔。起因：pikachu 2026-10-23 retro——整份簡報貼進 prompt 兩次，且曾誤送佔位文字。也縮短 system1 選 model 時送往 TypeSafe 的 prompt。
- 測試需 Claude Code mod 測試環境（`claude-code/testing`），本機 bun 無法執行；改動只動字串，以 bun 載入 prompts.ts、build register.ts 確認語法。

## 2026-10-20（移除 ship）
- 使用者決定移除 `ship` plugin（`/ship`）：刪除 `ship/`、marketplace.json 條目與 README 說明；下方歷史紀錄保留原樣。

## 2026-10-12
- 依 `history.jsonl` 統計常用指令（/exit、/model、/usage、/status、/clear、grill-with-docs、implement；
  自然語言：commit and push、code-review 後 commit、新 session 前先記錄進度）。
- 決定新增兩個 mod：
  - `claude-buddy`：輸入框上方的 Claude 娃娃，依 context % 說話；段落結束且 ≥50% 時以小模型判斷是否建議開新 session。
    省資源原則：不輪詢，只在 `session.measure` / `turn.complete` 更新；模型呼叫改為每個收尾且 ≥50% 的段落一次（詢問中不重入；原「每 3 段一次」已於 2026-10-12 取消）、失敗退回本地規則。
  - `ship`：`/ship` 指令，流程為獨立 sonnet code-review → 使用者確認 commit 訊息 → commit & push。
- 假設：API 只提供 `AbovePrompt` band，視為「usage bar 下方」的實際位置。
- 分工：兩個 sonnet 實作 agent 並行；實作完成後由另一個不同的 agent review，再 commit。
- 狀態：已實作並通過 review，待 commit；待實機驗證：/ship 的 detached prompt.submit、buddy 與 handoff-button 外掛順序。（已作廢：handoff-button 已移除）
- 命名：plugin 名稱因 `claude-` 為保留字而改為 `context-buddy`，資料夾已由 `claude-buddy/` 改名為 `context-buddy/`（上方 `claude-buddy` 為早期代稱）。
- review 修正已套用：isWrapUp 待辦語氣優先、generation 計數丟棄過期 verdict、verdict 僅對該段落有效、交接提示需下層有 key=`handoff` 按鈕、
  /ship prompt 納入 untracked 與 staging 限制、補充說明置於約束之後。

## 2026-10-12（context-buddy：換新 session 按鈕）
- context-buddy 由「只說話」改為段落結束且適合開新 session 時顯示按鈕（key=`buddy-handoff`）：按下 → 送 REQUEST（七章節，存 `.claude/handoffs/handoff-<stamp>.md`）→ turn.complete 存檔 → detached `/clear` → `$.prompt.submit` OPENING；失敗退回 `$.prompt.fill` + toast（fill 也包 try/catch）。
- 顯示條件：主執行緒、非 isWorking、非 hasSurvey、phase idle，且 `verdict.restart===true`；或 verdict 為 null 且 wrapUp 且 context≥75%（詢問進行中不套用後備，新增 atom `asking`）。
- haiku 判斷 prompt 強化：依答覆中的下一步／待辦判斷與目前脈絡是否相關；未提及時以 context% 為主。
- 新增 atom：`phase`（idle/writing/clearing）、`asking`；與 handoff-button 共存：下層出現「交接：」狀態文字時隱藏自己的按鈕，避免雙重交接。（已作廢：handoff-button 已移除）
- 待實機驗證：按鈕在 AbovePrompt 的排版（Box 內 Text + Button 同列）、detached `/clear` 後 `prompt.submit` 是否照常送出、與 handoff-button 同時存在時的外層／內層順序、detached `/clear` 觸發的 `session.end{reason:'clear'}` 會把 phase 重置為 idle（已確認不影響 OPENING 的 `prompt.submit`，之後 `update(phase,'idle')` 為冪等）。（已作廢：handoff-button 已移除）

## 2026-10-12（context-buddy：review 修正）
- `/clear` 只觸發 `session.end{reason:'clear'}`、不觸發 `session.start`（d.ts SessionEndInput、reference.md）。新增 `session.end` hook 與 `session.start` 共用同一套重置：generation/epoch+1、pendingPath=null、isAsking=false、phase→idle、asking→false、清 verdict、wrapUp=false。
- 熱重載後 atom 保留、閉包變數重置：重置不再依賴 pendingPath，phase 非 idle 一律改回 idle。
- `epoch` 計數只在 session 邊界 +1：重置前發出的舊詢問收尾時不再動 isAsking／asking，避免誤關新一輪詢問的旗標；舊 verdict 仍由 generation 丟棄。
- 按鈕連按：guard 通過後、第一個 await 前同步設 `isStarting`，finally 還原。
- turn.complete：asking=true 先於 wrapUp 寫入，避免 verdict=null/asking=false/wrapUp=true 過渡態讓按鈕閃現。
- 與 handoff-button 的反向重複觸發：buddy 進行中時狀態文字加註「（請勿再按『交接』）」；`hasText(below,'交接：')` 與其文案耦合（已於程式註解標明），handoff-button 未改。（已作廢：handoff-button 已移除）
- handoff() 的 `update(phase,'clearing')` 與空摘要 toast 包 try/catch，避免 phase 卡 writing。
- 設計取捨（S4，已解決，見下方「每個收尾段落都詢問」）：後備規則（verdict 為 null + wrapUp + ≥75%）與「每 3 個收尾段落才詢問」並存。詢問間隔內（及詢問失敗、模型回壞資料時）verdict 為 null，≥75% 且該段落收尾就會顯示按鈕；也就是 ≥75% 時按鈕不依賴模型判斷，可能在「下一份工作仍與脈絡相關」時提示換新 session。取捨：高 context 時寧可多提示一次，也不讓使用者因模型沒被問到而錯過；按鈕只是建議、不自動執行。
- 測試：47 項通過。變異驗證：移除 session.end 重置 → 3 項失敗；session.start 改回依賴 pendingPath → 1 項失敗；移除 isStarting → 雙擊測試失敗；移除 epoch 判斷 → 1 項失敗；移除交接分支 wrapUp 重置 → 1 項失敗。

## 2026-10-12（移除 handoff-button，併入 context-buddy）
- 決定：只留 context-buddy 的「換新 session」按鈕；`handoff-button/` 目錄已 `git rm`（可由 git 還原），marketplace.json 與 README 同步移除。
- context-buddy 移除與 handoff-button 共存的耦合：`hasKey(...,'handoff')`、`hasText(...,'交接：')`、「可按『交接』」提示、「（請勿再按『交接』）」註記、`otherBusy`、`HANDOFF_HINT_PERCENT` 及對應測試（刪 2 項：清空中文字不附加、handoff-button 進行中隱藏按鈕；改寫 1 項：共存提示）；共存測試改為通用的「下層 AbovePrompt 被保留並組合」。仍保留 `next(e)` 組合與 isTree 判斷。按鈕顯示條件與交接流程未變。
- 使用者端待辦：執行 `/plugin uninstall handoff-button@my-mods`（本 repo 不改使用者 settings.json）。
- 「與 handoff-button 外掛順序」的待實機驗證項目作廢。

- context-buddy 版本升為 0.2.0（功能大幅變更，避免快取的 0.1.0 不更新）。
- 建議補測（低優先）：phase≠idle 時 onPress 直接返回（目前拿掉該行測試仍全過）。

## 2026-10-12（context-buddy：每個收尾段落都詢問）
- 需求：「到一個段落，且目前 context＋下一份工作適合開新 session，才顯示按鈕」。原「每 3 個收尾段落詢問一次」使其餘段落只靠後備規則（不評估下一份工作），50–74% 的中間段落完全無判斷。
- 改動：移除 `ASK_EVERY_SEGMENTS` 與 `segmentsSinceAsk` 計數器；`shouldAsk(pct)` 只看 `pct >= 50`，呼叫端以 `isWrapUp` 把關，每個「收尾且 ≥50%」段落詢問一次。`isAsking` 防重入、`generation` 丟棄過期結果、`epoch`（舊詢問收尾不動新旗標）、session.end/start 重置、`asking` atom 皆保留。
- 後備規則（verdict=null + wrapUp + ≥75% + 非詢問中）語意不變，現在只在模型失敗／回壞資料／逾時／結果被丟棄時才會生效。S4 取捨因此解決。
- 已知殘餘：詢問進行中又到來的收尾段落會被略過（不重入），該段落若舊詢問結果被 generation 丟棄，則只剩後備規則（≥75%）；成本控制優先，維持現狀。
- 成本控制未變：僅主執行緒 turn.complete、<50% 與非收尾段落不問、交接回合不問、不輪詢；haiku／effort low／maxTokens 200／timeout 20s。

## 2026-10-13（新增 action-chips）
- 需求：回覆後在輸入框上方顯示小框框；要使用者開啟的檔案／網址點了開啟，指令點了複製；每次回覆後更新或清空；依回覆順序由左至右、過長換行；標籤寫「這是什麼」而非檔名（例：web demo、mobile demo）。
- 做法：`turn.complete`（只看主執行緒）從 `e.answer` 抽取 → 路徑需 `$.fs.stat` 存在才收 → 先放備用標籤（檔名／指令開頭），再用 haiku（effort low、timeout 4s）寫描述性標籤；逾時或失敗就留備用標籤。最多 12 個。
- 抽取規則：sh/bash/zsh/shell/console 的 code fence 整塊算一個指令；無語言的 fence 需第一行像指令；行內只收 `! ` 開頭的指令（一般的 `pnpm test` 不收，避免把提到的指令名都做成框）；網址只收 ASCII、括號平衡；路徑去掉 `:12-20`、`#L5`、`#章節`。
- 安全：可執行副檔名（.app/.command/.sh…）用 `open -R` 只在 Finder 顯示。
- 中斷（isAborted）清空；回覆進行中（isWorking）隱藏；與 context-buddy 相同以 `next(e)` 組合下層 band，小框框在上。
- 獨立 sonnet review 的高／中項已修；未做：兩輪 target 完全相同時舊標籤可能套用到新結果（影響小）、未閉合 code fence、巢狀 fence。
- 測試 4 項通過。
- 0.1.1：使用者回報 code fence 裡的 `/plugin install …` 沒出現框框。修正：slash command（斜線開頭且帶參數）在無語言 fence 與行內都算指令；只有一個字的 `/clear` 仍不收，以免把路由名稱（如 `/events`）誤當指令。

## 2026-10-13（移除 context-buddy）
- 決定：使用者要求刪除 context-buddy；目錄已 `git rm`（可由 git 還原），marketplace.json 與 README 同步移除。上方 context-buddy 相關紀錄保留作歷史。action-chips 內「與 context-buddy 相同」的註解僅為歷史說明，組合下層 band 的邏輯不變。
- 若曾安裝：`/plugin uninstall context-buddy@my-mods` 再 `/reload-plugins`。

## 2026-10-13（marketplace 改名 cch）
- marketplace 名稱由 `my-mods` 改為 `cch`；README 安裝步驟改為 `marketplace add` + `<mod>@cch`。GitHub repo（cch-agent/claude-mods）與本機資料夾名稱未動。
- 已安裝舊名的使用者需重裝：`/plugin uninstall <mod>@my-mods`、`/plugin marketplace remove my-mods`，再裝 `@cch`（settings.json 的 `enabledPlugins` 鍵名會跟著變）。

## 2026-10-13（加入 MIT LICENSE 並改為 public）
- 公開前掃描：無 secret／token／真實絕對路徑；已知 git 作者 email 會公開（使用者接受）。加入 MIT LICENSE（版權 ChengHung, 2026）。

## 2026-10-13（新增 system1）
- 需求：把用 Jev 做的判斷集中成可開關的 skill（後端目前為 TypeSafe Jev；`/plugin disable system1@cch` / `enable`）。
- 做法：plugin + skill（`system1/skills/system1/SKILL.md`）；`pick-model.py` 從 `~/.claude/scripts` 搬入 `system1/skills/system1/scripts/`（原檔已刪）；API key 留在 `~/.claude/settings.json` 的 env，不入 repo。
- （已被 hook 版取代；CLAUDE.md 最終只保留模型分級作為退路）
- 需 push 後執行 `/plugin marketplace update cch` + `/plugin install system1@cch` 才生效。
- 改名：原名 `jev`，改為 `system1`——toggle 代表「是否用 System One 模型判斷」，後端目前是 Jev，之後可能換；換後端只改 scripts 與 SKILL.md 的「目前後端」，輸出介面不變。

## 2026-10-13（system1 改為 hook）
- 改用 hook 的原因：skill 版靠模型自己想到要呼叫，不一定觸發、要佔 context、還得在 CLAUDE.md 寫規則；hook 掛在 `tool.call`（Agent）上，必定觸發、不佔 context、不需 CLAUDE.md 規則。`system1/skills/` 與 `pick-model.py` 已刪除。
- 做法：`system1/hooks/register.ts`，`on('tool.call', { tool: 'Agent' })`。`subagent_type === 'fork'` 略過；API key 由 `$.env.get('TYPESAFE_API_KEY')` 讀（沒有就不動）；一次請求平行問 5 題 Noul（state = description + prompt 前 6000 字，instructions 引用 `` `prompt` ``），`$.http.fetch` 逾時 3 秒（HttpInit 無 timeout，用 `$.clock.sleep` + Promise.race）。
- 五題：needs_architecture（架構／取捨）、needs_deep_reasoning（深度分析／多步推理）、design_settled（已定案照規格做）、modifies_code（寫／改程式碼、測試或審查）、lookup_or_chore（查找／格式化／重複性操作）。
- 組合規則（`decideModel`，已 export 測試）：max(架構, 深度推理) ≥ 0.65 且 design_settled < 0.65 → opus；否則 lookup_or_chore ≥ 0.65 且 modifies_code ≤ 0.35 → haiku；否則 modifies_code ≥ 0.65 或 design_settled ≥ 0.65 → sonnet；其餘不覆寫。不確定帶 (0.35, 0.65)：只檢查該分支用到的題目，落入就回 null（不覆寫）。
- 失敗退路：沒 key、網路錯誤、非 2xx、JSON 壞、欄位缺、逾時、hook 自身例外（`.catch`）一律 `next(e)` 不動，不拋錯；不記錄 headers／key。status 顯示 `<model>（原 …）` 或 `保留 <原值|未指定>`（引擎已自動加 `system1: ` 前綴，不重複寫）。
- 實測（真實 API）：架構規劃 → opus；照規格實作加測試 → sonnet；搜尋 repo TODO → haiku。
- 已知限制：無法分辨使用者明確指定的 model（會被覆寫）；需要時停用 plugin（`/plugin disable system1@cch`）。
- 後續階段：2) `/plan` 指令產出拆題檔（四層把關：prompt 定義原子、程式檢查格式、Jev 檢查每條、使用者確認）；3) 偏離檢查與 review hook + D 的 skill；4) 記錄 Jev 答案與後續結果供校準。
- 決定：`decideModel` 維持保守設計——某分支的關鍵題一落在不確定帶就回 null、不往下走（例：needs_architecture 0.5 + modifies_code 0.9 → null）。null 會保留主 session 依分級填好的 model，本身就是合理退路；測試已鎖住。
- 逾時等待同時綁 `next.signal`，使用者中斷時一起結束；fetch 無法取消，只是不再等它。

## 2026-10-13（system1 第 2 階段：grilling 收尾拆題，進行中）
- 完整設計：`context/system1-phase2-design.md`（實作以它為準）。
- 使用者決定：不做 slash command（內建已有 `/plan`），拆題接在 `grilling`／`grill-with-docs` 收尾，能搭配 grilling 提問；規格、狀態、檢查紀錄全放 `context/specs/<id>.json`（進版控、無指標檔，以 `pickActiveSpec` 推導生效者；已作廢，見 2026-10-20）；確認後停下等指令；Jev 只問三題。
- 例行判斷（主 session）：已確認的規格被修改 → 同一檔回 draft，重新確認前沒有規格生效（原定「上一份生效」與單一檔案規則衝突）；schema 錯誤不計輪數，由 planner maxTurns 兜底；planner 只以 `$.agent.register` 註冊。
- 分工：U1 plan.ts 純函式、U2 register.ts hook 與工具、U3 planner／SPEC_TAIL prompt（依 writing-for-agents），三個 sonnet 並行；完成後由獨立 agent review。
- 第 1 階段 0.1.1（status 去除重複的 `system1: ` 前綴）尚未 commit，與第 2 階段一起出貨。
- 2026-10-13 兩輪獨立 review 完成（66 測試通過）。補強內容見設計文件末「Review 後的補強」；另修 PLANNER_PROMPT：結束條件只剩「全部通過」「已達重寫上限」，「不再提問」只表示不再新增 open_questions、仍須重寫寫法問題。
- 留待第 3 階段：`pickActiveSpec` 比照 parseSpec 檢查 id 等於檔名。（已作廢：函式於 2026-10-20 刪除）
- 待實機驗證（`claude --plugin-dir system1` 新 session）：grilling／grill-with-docs 收尾只出現一次、planner 可呼叫 submit_plan、前景執行與摘要、首次建立 context/specs、confirm 對話框與 status、狀態列前綴只一次。
- 使用者要求：拆題觸發改為 skill 名稱含 `grill` 或 `plan`（不分大小寫）；同一回合只附加一次（`prompt.submit` 重設旗標）。README 補上第 2 階段說明。

## 2026-10-13（system1 暫停於第 2 階段）
- 0.2.0 已出貨（804d44e），實機驗證 5 項通過。使用者決定先使用第 2 階段一陣子再進第 3 階段。
- 第 3 階段開工前：請使用者提供 simple design 規則清單，逐條分為程式／Jev／agent 判斷；~~`pickActiveSpec` 補 id 等於檔名檢查~~（已作廢，見 2026-10-20）。
- 使用期間值得留意：`plan` 觸發範圍是否過廣、planner 拆題品質、Jev 三題的誤判（可作第 4 階段校準素材）。

## 2026-10-20（system1 0.3.0：confirm_plan 只標明確取代的規格）
- 使用端（pikachu）回報：一次 grilling 拆出的多份並存規格依序 confirm 後，只剩最後一份 confirmed，前幾份與不相干的舊規格都被標 superseded（10-18、10-19、10-20 三次）。規格檔受 hook 保護，使用端改不回。
- 根因（已用紅燈測試證實）：`confirm_plan` 寫入 confirmed 後會把其他所有 confirmed 改成 superseded，源自「一次只生效一份」的舊假設（`pickActiveSpec`）；但沒有任何程式讀 status，該假設也不符合實際用法。
- 修法：`submit_plan` 新增選填 `supersedes: string[]` 存進規格；`confirm_plan` 只把列出的 id 標 superseded（不合法 id、自己、不存在、內容 id 與檔名不符、已 superseded 皆略過；draft 也標，因重新拆題時舊版本可能未確認）。回傳多一行「已標 superseded：…」，詢問句附「將取代 …」。重派未帶 supersedes 時沿用舊值，帶 `[]` 清空。
- prompt：SPEC_TAIL 第 2 步簡報要寫取代的舊規格（主 session 查 `context/specs/` 對照 intent 附 id）、planner 第 4 步填 supersedes、第 6 步括號同步。
- 刪除 `pickActiveSpec`（無呼叫端）。並存的 confirmed 都有效；superseded 只是標記。第 3 階段若需要「適用的規格」，屆時另行設計（例如由工作單路徑指定）。
- 版本升 0.3.0（schema 變更，避免快取不更新）。
- 使用端待辦（不屬本 repo）：更新 plugin 後，把被誤標的規格改回 confirmed；更正其 progress.md 中「開始實作哪一份，先對那一份重新 confirm_plan」的說法。

## 2026-10-20（system1 0.4.0：confirm_plan 一次確認多份、拆題流程走到 confirmed）
- 使用者要求：一次 grilling 的多份規格要能一次確認、一次出貨；流程要確實走到 confirmed。
- `confirm_plan` 改收 `spec_ids`（保留 `spec_id` 相容），只問一次、整批同進退（修改／取消／無法詢問／詢問期間任一份被改寫 → 全部不動）；draft 與 superseded 都可確認（使用端把誤標 superseded 的規格改回 confirmed 也走這裡，不需重新 submit）。回傳分段：已確認規格／原本就是 confirmed／略過（附原因）／已標 superseded。寫入失敗為例外：已寫入者保留，失敗者列入略過，重呼叫帶全部 id 補上。supersedes 取本次確認成功者的聯集並排除本批 id。
- SPEC_TAIL：簡報存 `context/briefs/`、可獨立實作的範圍各一份、「取代的舊規格」必填（無則寫「無」，planner 帶 `[]`）；一次派一個 planner（Agent hook 以最後一次 submit 的 `state.written` 附摘要，平行派會配錯）；第 5 步每次 spec_ids 帶全部、依最近一次回傳分支，完成條件為全部 spec_id 已 confirmed。
- 決定（例行判斷）：使用者取消或無法詢問時跳過第 6 步（不 commit draft），回報各份狀態後結束。
- 0.3.0 的「取消時訊息誤稱維持 draft」一併修正（改列各份實際狀態）。
