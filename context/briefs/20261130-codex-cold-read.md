# 需求簡報：system1 以 Codex 冷讀取代 Jev 檢查

決策背景見 `docs/adr/0001-codex-cold-read-replaces-jev.md`；用語見 `GLOSSARY.md`（需求簡報、規格、條目、冷讀、討論輪）。

## 本意

拿掉 system1 裡所有 TypeSafe Jev 的用途，規格品質改由主 session 呼叫 Codex（ChatGPT 訂閱登入，非 API）冷讀需求簡報與規格，並與 Codex 討論到雙方同意，或滿 5 輪後把未同意的項目交給使用者決定。

## 限制與決定

1. 冷讀檢查三件事。使用者原話：「確認 1. 驗收規格沒有偏離本意 2. 驗收規格不會造成沒context的agent誤會 3. 驗收規格沒有模糊不輕的驗收條件」。
2. 「偏離本意」有兩種比對：需求簡報是否忠於簡報裡附的使用者原話，以及規格是否忠於需求簡報。使用者選擇：「簡報＋使用者原話」。
3. Codex 只讀得到該份需求簡報與該份規格，讀不到 repo 和對話。使用者選擇：「只給簡報與規格」。做法：建一個空的暫存目錄，只放這兩份檔案的副本，在裡面以唯讀 sandbox 執行 Codex。
4. 呼叫方式不限 MCP，只要用 ChatGPT 訂閱額度即可。使用者原話：「只要走訂閱就好」。已查證：本機 codex-cli 0.172.0 為 `Logged in using ChatGPT`；`codex exec` 支援 `-s read-only`、`--output-schema`、`-o`、`codex exec resume <id>`；說明中沒有列出 `mcp-server` 子指令。呼叫由主 session 用 Bash 執行（mod runtime 其實有 `$.process.run`，`register.ts` 已用來跑 git；2026-11-30 prototype 更正，原寫「沒有執行外部程式的 API」有誤，但仍維持由主 session 呼叫）。`codex exec` 必須接 `< /dev/null`，否則會等 stdin 卡住。
5. Codex 有意見時，Claude 與 Codex 討論到彼此同意。使用者原話：「讓codex and claude code討論，到彼此同意為止」。
6. 討論由主 session 主持。使用者選擇：「主 session 主持」。主 session 對每條意見只做三種處置之一：屬於需求簡報的問題，自己改簡報；屬於規格的問題，重派 `system1:planner`；不同意，回覆理由給 Codex。之後請 Codex 重審。每一輪 Codex 都要看得到前幾輪的意見與回覆。
7. 討論最多 5 輪。第 5 輪後仍未同意的項目，列在確認清單最上方，附雙方論點，由使用者決定。使用者選擇：「最多 5 輪，未同意的交你決定」。
8. 拿掉 Jev，由 Codex 取代。使用者選擇：「拿掉 Jev，Codex 取代」。範圍包含：
   - `submit_plan` 的第 3 層檢查：`system1/hooks/register.ts` 的 `runLayer3`、`LAYER3_*`，以及 `system1/hooks/plan.ts` 的 `buildItemRequest`、`parseItemAnswer`、`judgeItem`、`Layer3` 型別。
   - Agent 工具 hook 的 model 改寫：`register.ts` 的 `decideModel`、`buildRequest`、`parseNouls`、`statusText`、`API_URL`、`TYPESAFE_API_KEY` 的讀取。
   - Agent hook 對 `system1:` agent 的處理保留：planner 回來後附上規格摘要。
9. 拿掉兩個舊限制：最多 30 條（`MAX_ITEMS`），以及 3 輪自動重寫的上限（`roundState` 的 reject 與 write-final）。使用者選擇：「兩個都拿掉」。
10. 保留 planner、`submit_plan` 的格式檢查與程式檢查（`flagSuspicious` 產生的 layer2 標記），以及 `confirm_plan`。
11. 冷讀與討論的紀錄寫進規格 JSON，取代原本 `checks.layer3` 的位置。內容包含：每一輪 Codex 的意見、主 session 的處置與理由、最後未同意的項目。規格檔受 hook 保護（`isGuardedSpecPath`），所以要新增一個 system1 工具負責寫入。使用者選擇：「寫進規格 JSON」。
12. 規格條目 `verify_by` 的值 `jev` 改名為 `diff`。舊規格檔裡的 `jev` 仍要讀得進來，並當成 `diff` 處理。使用者選擇：「改成 `diff`，舊檔的 `jev` 仍可讀」。
13. plugin 名稱維持 `system1`，工具名 `mcp__system1__*` 不變；`plugin.json` 的 description 與 `README.md` 改成不提 Jev、TypeSafe。使用者選擇：「先不改名」。
14. 收尾流程（`system1/hooks/prompts.ts` 的 `SPEC_TAIL`）：planner 回報、沒有 open_questions 之後，先做冷讀討論，再進入 `confirm_plan`。確認清單的排序改為：未同意項目、layer2 標記、其餘條目（原本的 Jev fail、unsure 分類拿掉）。

15. 寫入冷讀紀錄的工具名為 `record_cold_read`，規格 JSON 的鍵為 `checks.cold_read`。使用者選擇：「record_cold_read／checks.cold_read」。
16. `record_cold_read` 的輸入用結構化欄位：`spec_id`、`round`、`comments[{text, disposition: edit_brief|replan|rebut, reason}]`、`unresolved[{text, codex_argument, claude_argument}]`。使用者選擇：「結構化欄位」。
17. `roundState` 的 `askAllowed`（revision 達 3 時回應「不再提問」）一併拿掉，不再限制 planner 提問的次數。使用者選擇：「一併拿掉」。
18. `context/system1-phase2-design.md` 的內容不改，只在開頭加一行標註：「已部分被 `docs/adr/0001-codex-cold-read-replaces-jev.md` 取代」。使用者選擇：「不改內容，開頭加標註指向 ADR 0001」。

19. 冷讀輪數：同一次冷讀討論中，因 Codex 意見而重派 planner、規格重新送出，輪數繼續累計，不歸零；只有使用者在確認階段要求修改、重新拆題後，冷讀才從第 1 輪重算。使用者選擇：「討論中重派不歸零」（2026-11-30，起因：原寫法讓 5 輪上限可被重派繞過）。

## 主 session 的例行假設（未經使用者逐條確認，冷讀時可挑戰）

- 舊的冷讀紀錄要保留成歷史。
- 寫入冷讀紀錄不算規格內容變更，不會觸發 `confirm_plan` 的「已更新，請重新確認」。
- 拿掉 3 輪上限之後，planner 對 layer2 標記各處理一次就回報；判斷是誤報的標記可以保留，不必反覆送出到清空為止。
- plugin 版本升到 0.5.0（schema 有變更，避免沿用快取的舊版）。

## 已知檔案

- `system1/hooks/register.ts`：hook、`submit_plan`、`confirm_plan`、planner 註冊、規格檔保護、Agent hook。
- `system1/hooks/plan.ts`：規格型別、`validateSpec`、`flagSuspicious`、`roundState`、`formatReport`、`MAX_ITEMS`、`VERIFY_BY`。
- `system1/hooks/prompts.ts`：`PLANNER_PROMPT`、`SPEC_TAIL`。
- `system1/hooks/plan.test.ts`、`system1/hooks/register.test.ts`：測試。需要 Claude Code mod 測試環境，本機 bun 無法執行（見 `context/progress.md` 2026-10-24）。
- `system1/.claude-plugin/plugin.json`、`README.md`。
- `context/system1-phase2-design.md`：第 2 階段的設計文件。

## 不做的事

- 實作前讓 opus subagent 與 Codex 討論架構：另寫一份簡報，先用 prototype 驗證。
- plugin 改名。
- 遷移 pikachu、handy-coach、law 的舊規格檔。
- Codex 冷讀之外的其他審查，例如實作後的 code review。

## 取代的舊規格

無（本 repo 沒有 `context/specs/`）。
