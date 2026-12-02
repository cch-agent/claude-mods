# 需求簡報：審查者可切換（Codex／Grok／Gemini／自訂 CLI，訂閱或 API）

決策背景見 `docs/adr/0002-switchable-reviewer.md`、`docs/adr/0001-codex-cold-read-replaces-jev.md`；用語見 `GLOSSARY.md`（審查者、計費方式、檔位、冷讀、討論輪）。

## 本意

使用者原話：「現在有些review和討論是和codex，我希望能用某個指令去替換使用的訂閱方案，例如gemini and grok。最佳的情況可以自動對應到新的cli且設定是使用訂閱額度還是api。」

## 限制與決定

標「使用者選擇」的是使用者在選擇題的選項；標「假設」的是主 session 的例行判斷，使用者未逐條確認。

### 範圍
1. 冷讀改用設定值，另提供共用執行入口，讓架構討論與臨時 code review 用同一個審查者；OpenAI 的 codex plugin（`/codex:review` 等）保持原樣。使用者選擇：「冷讀＋通用討論入口」。
2. 全部放在 system1 plugin，不另立 plugin。使用者選擇：「放進 system1」。

### 設定
3. 設定分全域與專案，專案覆寫全域。使用者選擇：「全域＋專案可覆寫」。全域檔 `~/.claude/reviewer.json`（路徑為假設），專案檔 `<git root>/.claude/reviewer.json`。
4. 專案檔只能覆寫 `reviewer`、`billing`、`model`；其他鍵一律忽略，因此自訂 CLI 指令與檔位對應只認全域檔。專案設定選到 API 計費時，首次先問使用者一次。使用者選擇：「選家／計費／model」。假設：已同意的專案根目錄記在全域檔的 `approved_api_projects`；使用者拒絕時不執行審查者，視為不可用。只要專案檔的 `reviewer`、`billing` 或 `model` 任一項有生效且最後計費為 `api`（包括 `billing` 沿用全域），就算「專案設定選到 API 計費」，三種 `kind` 都適用；同意後只在全域檔的 `approved_api_projects` 追加本專案根目錄，其他鍵與清單內原有路徑不變，並以合併結果的 API 模式執行。使用者選擇：「要問」。
5. 設定欄位（假設）：`reviewer`（名稱字串）、`billing`（`sub` 或 `api`）、`model`（選填字串）、`tiers`（每家的 fast／deep）、`custom`（自訂 CLI）、`approved_api_projects`。`reviewer`、`billing` 各自在兩層都沒有寫時，分別預設 `codex`、`sub`（包括檔案存在但只有 `custom` 或 `tiers` 的情況）。JSON 壞掉或值不合法（含不認得的 reviewer、billing 不是 sub 或 api）時回報錯誤、不執行審查者，回傳文字指出哪個檔（JSON 壞掉時）或哪個鍵不合法，全域檔與專案檔都適用。合併規則：專案檔有寫的鍵取專案檔，沒寫的沿用全域檔；唯一例外是專案檔寫了 `reviewer` 而沒寫 `model` 時，不沿用全域的 `model`。因此專案檔只寫 `billing` 時保留全域的 `model`。
6. 指令 `/reviewer <家> <sub|api> [model] [--project]`。不帶參數時顯示合併後生效的設定與各家（內建三家與自訂）在 sub、api 兩種計費下的可用狀態，判定依第 15 點；加 `--project` 只寫專案檔，否則寫全域檔。未給 model 時清除該層的 `model`（全域檔與專案檔都適用），其他鍵（`tiers`、`custom`、`approved_api_projects`）原樣保留。已寫在全域檔 `custom` 的名稱也是合法的家，可用值清單要列入。使用者選擇：「/reviewer 帶參數」。參數不合法（不認得的家、計費不是 sub 或 api）時不寫檔，回覆可用值。

### 各家 CLI
7. 內建 codex、grok、gemini 三家，自動偵測是否安裝；新 CLI 在全域設定檔寫指令範本即可加入，不必改 mod。使用者選擇：「內建三家＋自訂設定檔」。gemini 的執行檔是 `agy`（Antigravity CLI）。
8. 自訂 CLI 的格式（假設）：`custom.<名稱>` 含 `sub` 與 `api` 兩個選填的 argv 陣列（依計費方式擇一，缺哪個就不支援那種計費）、`prompt`（`stdin`、`arg` 或 `file`）、`api_key_env`（環境變數名）。argv 中可用 `{model}`、`{effort}`、`{prompt}`、`{prompt_file}` 佔位；不經 shell。model 或 effort 沒有值時，argv 中含該佔位的元素移除；若它的前一個元素是以 `-` 開頭的旗標，旗標一併移除。自訂名稱不可與內建三家（codex、grok、gemini）任一相同，相同時回報錯誤、不執行。
9. 執行位置是在系統暫存區新增的空目錄，不在 git root 之下，內容內嵌在 prompt，審查者不讀 repo。使用者選擇：「只看內嵌內容」。實測（2026-12-02）：`agy --sandbox` 擋不住寫檔；`agy --mode plan`、`grok --permission-mode plan` 會改變輸出，所以不用 plan mode。
10. 內建指令（審查者輸出取 stdout，codex 例外取 `-o` 檔；已在本機實測 grok、agy 的 sub 模式）：
    - codex：`codex exec -s read-only --skip-git-repo-check --ephemeral -o <檔>`，prompt 走 stdin（參數 `-`）；model 用 `-m`，effort 用 `-c model_reasoning_effort=<值>`。
    - grok：`grok --prompt-file <檔> --sandbox read-only --no-memory --disable-web-search --no-subagents`；model 用 `-m`，effort 用 `--reasoning-effort`。
    - gemini：`agy --sandbox -p <prompt>`；model 用 `--model`；`agy` 不接受空的 `-p` 加 stdin，prompt 只能走參數。model 名稱已含 effort（例：`gemini-4-carbon-high`），不另給 effort。

### 計費方式
11. API key 只讀環境變數，mod 只檢查是否存在，不儲存、不顯示。使用者選擇：「只讀環境變數」。變數：codex 用 `CODEX_API_KEY`、grok 用 `XAI_API_KEY`、gemini 用 `GEMINI_API_KEY`。key 的值不得出現在 argv，這對內建三家與自訂 CLI 都適用。
12. 訂閱模式在該次執行移除會觸發 API 計費的變數（以 `env -u` 前置，因為 `$.process.run` 的 env 只能新增）：codex 移除 `CODEX_API_KEY`、`OPENAI_API_KEY`；grok 移除 `XAI_API_KEY`、`GROK_CODE_XAI_API_KEY`；gemini 移除 `GEMINI_API_KEY`。自訂 CLI 移除其 `api_key_env`。
13. API 模式不改動原有登入狀態，並保留該家的 API key 變數（不加 `env -u`）。設定檔、專案覆寫、改選三種來源的 `api` 都要以 API 模式執行：codex 的 `CODEX_API_KEY` 對 `codex exec` 優先於 ChatGPT 登入；gemini 以 `--settings '{"modelProvider":"gemini"}'` 逐次指定；grok 有登入時登入優先於 `XAI_API_KEY`，所以把 `GROK_AUTH_PATH` 設為暫存目錄中不存在的檔。grok API 模式以假 key 測得「Not signed in」，沒有真 key 可驗證，實作者須在沒有真 key 時，於 `README.md` 的 system1 段落與 `context/progress.md` 兩處標為未驗證（假設）。不使用 codex 的 `forced_login_method`（有未證實的個人回報指出它會刪除登入資料）。
14. `~/.gemini/antigravity-cli/settings.json` 的 `modelProvider` 為 `gemini` 時，gemini 的 sub 模式視為不可用（否則會走 API），失敗回傳與 `/reviewer` 也要如此標示；api 模式不受影響，仍可執行。各家登入狀態只影響 sub 模式；執行檔不存在時 sub 與 api 都不可用，四類 CLI 皆同。mod 一律不寫入這個檔。
15. 可用狀態的判定：執行檔存在；sub 模式下 codex 用 `codex login status` 的輸出含 `ChatGPT`，grok 用 `grok models` 的輸出含 `logged in with`，gemini 用 `agy models` 退出碼為 0；API 模式看對應環境變數非空。自訂 CLI 只看 argv[0] 存在，API 模式另看變數。

### model 與檔位
16. model 優先序：指令或設定指定的 model，其次 Jev 選的檔位，最後 CLI 預設。使用者選擇：「只在未指定時，選檔位」。指定 model 時不呼叫 Jev、不帶 effort，各家皆同。
17. 檔位的 model 與 effort 都換。使用者選擇：「model 與 effort 都換」。內建初始值（使用者選擇「採用」），可在全域檔 `tiers` 覆寫：
    - codex：快 gpt-6.2-sol／medium；深 gpt-6.2-astra／high
    - grok：快 grok-4.7／medium；深 grok-4.7／xhigh
    - gemini：快 gemini-4-hydrogen-medium；深 gemini-4-carbon-high（無 effort）
    自訂 CLI 在全域檔有 `tiers.<名稱>` 時，同樣由 Jev 選檔位並帶該檔位的 model 與 effort；沒有時用其 CLI 預設，不呼叫 Jev。合併或改選後沒有 model，就屬於「未指定」，照樣走 Jev 檔位。
18. Jev 只收到任務類型、一句目的、條目數、內容長度。使用者選擇：「摘要與規模」。呼叫 TypeSafe（`https://api.typesafe.ai/v1/systemone`，`TYPESAFE_API_KEY` 由 `$.env.get` 讀，逾時 3 秒），問一題「這次審查是否需要深入推理」。三種 `kind` 都適用；`item_count` 只有 `cold_read` 必填，其他 kind 未帶時以 0 送出。沒有 key、逾時、錯誤、回應格式不符時用 CLI 預設（不帶 model 與 effort），四類 CLI 皆同。判定門檻為假設：機率 ≥ 0.5 選深，否則選快。
19. 這與 ADR 0001 的差異寫在 ADR 0002；README 與 plugin.json 的描述要說明 Jev 的用途與會送出的資料，因此先前規格 `20261130-0857-codex-cold-read-replaces-jev` 的 R4、R5、R7、R27b、R28d、R33、R34、R35、R47、R49、R50、R54 不再適用；R39、R45 的行為保留，其中「Codex」以「審查者」解讀（假設）。那份規格其餘條目仍有效，所以不列為取代。

### 執行工具
20. `run_reviewer` 工具由 system1 註冊，冷讀與通用討論都呼叫它。使用者選擇：「system1 提供工具」。輸入（假設）：`kind`（`cold_read`、`discussion`、`code_review`）、`purpose`（一句目的）、`content`（內嵌內容），`cold_read` 另帶 `spec_id` 與 `item_count`。主 session 負責組 `content`（冷讀時為簡報全文、規格全文、三項檢查、前幾輪意見與回覆）。回傳：審查者、計費方式、model、輸出全文；失敗時回原因與輸出末段。逾時 30 分鐘（2026-12-02 實測 grok-4.7／xhigh 審 199 條耗時約 12.5 分鐘，`$.process.run` 上限 10 分鐘不夠），因此審查者本體用 `$.process.spawn` 執行，逾時就結束子程序並回報失敗；內建三家與自訂 CLI 共用同一個執行函式，逾時與輸出處理只有一份；可用狀態等短指令仍可用 `$.process.run`。注意 `$.clock.sleep` 會消耗 hook 的預算（見型別檔的 `HookBudget`）。`discussion` 與 `code_review` 沒有另外的提示文字，由 `run_reviewer` 的工具說明寫明：架構討論用 `discussion`、臨時 code review 用 `code_review`，需要外部審查者意見時呼叫本工具。失敗回傳（包括未安裝、未登入、缺 key、執行失敗、缺結論行）都另附各家（含自訂）的可用狀態，供主 session 列選項。
21. 一次執行成功的條件：退出碼 0、輸出（codex 為 `-o` 檔，其他為 stdout）非空；`kind` 為 `cold_read` 時最後一個非空行還必須是「結論：同意」或「結論：仍有意見」；`discussion`、`code_review` 不要求結論行。`cold_read` 時由程式在 `content` 之後附加「最後一行固定寫上述兩種結論之一」的要求，不靠主 session 記得寫；`spec_id` 或 `item_count` 缺少、或 `spec_id` 不存在時回報錯誤。這個附加要求對 stdin、arg、file 三種傳法都適用。
22. 不可用時（未安裝、未登入、缺 key、額度用完、執行失敗）停下並讓使用者選，不自動換家、不自動改計費方式。使用者選擇：「停下並讓我選」。冷讀只有第 1 輪適用：主 session 用 AskUserQuestion 列出可用的審查者或結束；選定的家只用於這一次冷讀，不改寫設定檔（假設）。傳遞方式：`run_reviewer` 加選填的 `reviewer`、`billing`，只在 `kind` 為 `cold_read` 且該規格尚未固定審查者時有效；其他情況（已固定、或 kind 不是 `cold_read`）帶了任一欄位就回報錯誤、不執行任何審查者；`billing` 為 `api` 時，程式以 `$.ui.ask` 再確認一次，未同意就不執行；帶了改選欄位時只走這一次確認，不再跑第 4 點的專案檔 API 詢問（改選為 sub 就完全不問）；這次同意只對該次冷讀有效，不寫入 `approved_api_projects`。改選成功後，實際執行的家、計費、model、effort 照第 26 點寫入 `checks.reviewer`（「不改寫設定檔」只指 `reviewer.json`）；使用者拒絕、或改選後執行失敗（包括同意 API 之後）時不寫入 `checks.reviewer`。固定之後的第 2–5 輪不再詢問。SPEC_TAIL 的選項要把家與計費方式一起列（例如「grok 訂閱」「gemini API」），只列可用的組合。使用者選擇：「再確認一次」。`reviewer` 與 `billing` 必須兩者都帶，只帶其中一項就回報錯誤、不執行；改選時設定檔的 `model` 一律不沿用。使用者選擇：「兩者都要帶」。
23. 冷讀中途不換審查者。使用者原話：「冷讀中途不換審查者」。第 2–5 輪原審查者不可用時停下、規格維持 draft、已完成輪次保留，恢復後從下一輪續跑，審查者不變，`checks.reviewer` 不因失敗而改變。使用者選擇：「停下，稍後續跑」。
24. 同一份規格的審查者、計費方式、model、effort（包括檔位選出的 model 與 effort，以及 Jev 失敗時的「皆未帶」）在第 1 輪選定後固定，第 2–5 輪不再問 Jev，期間改 `/reviewer` 也不影響。固定只作用於 `cold_read`；`discussion`、`code_review` 即使帶了 `spec_id` 也依目前設定。使用者選擇：「第 1 輪選定後固定」。使用者在確認階段要求修改、冷讀從第 1 輪重算時，重新依當時設定選定（假設）。

### 紀錄與提示文字
25. `record_cold_read` 的 `unresolved[].codex_argument` 改名 `reviewer_argument`；舊規格檔的 `codex_argument` 仍可讀，不改寫舊檔。每輪紀錄另存審查者、計費方式、model。使用者選擇：「改名並相容舊檔」。這三個值由程式從該規格的 `checks.reviewer`（第 26 點）填入，不由模型提供；沒有 `checks.reviewer` 就不帶（假設）。
26. 固定選擇的保存方式（假設）：只有第 1 輪執行成功時（任何失敗、使用者拒絕 API、缺結論行都不寫入）把審查者、計費方式、model、effort 存進規格檔 `checks.reviewer`，續跑時從這裡讀；清除時點：`confirm_plan` 收到使用者要求修改（選「修改」或自由輸入）時，清除本次詢問的全部規格，未被詢問的規格不受影響；已 confirmed 的規格經 `submit_plan` 改回 draft 時也清除。冷讀討論中重派 planner（draft 重送）不清除。使用者選擇：「要求修改＋重新拆題」。規格檔受 hook 保護，所以只由 system1 寫入。
27. `SPEC_TAIL` 第 5 步改為呼叫 `run_reviewer`（寫明要傳 `kind`、`purpose`、`content`、`spec_id`、`item_count`），可用的審查者取自 `run_reviewer` 失敗回傳，不再含 `codex exec` 指令，文字改為「審查者」，保留三項檢查、三種處置、最多 5 輪、輪數續算規則。
28. README、`plugin.json`、`.claude-plugin/marketplace.json` 的描述改成可切換的審查者，並寫明隱私：內容會送到選定的審查者，Jev 只收到第 18 點的摘要。README 說明 `/reviewer` 用法與自訂 CLI 範例。
29. plugin 版本升為 0.6.0（假設：schema 有變更）。

### planner 推導、主 session 採用的假設
30. 全域檔 JSON 壞掉時 `/reviewer` 不寫檔，避免覆蓋 `tiers`、`custom`；回報文字含 `reviewer.json`。
31. CLI 失敗輸出含 API key 時，回傳文字遮掉 key（第 11、12 點列出的所有變數與自訂的 `api_key_env` 中非空的值，不限目前選的家），來源包括 stdout、stderr 與 codex 的 `-o` 檔。
32. 規格沒有 `checks.reviewer` 時，`record_cold_read` 仍可記錄，只是不帶審查者欄位。
33. Agent hook 不呼叫 fetch（守住「不用 Jev 改寫 subagent 的 model」）。

## 已知檔案

- `system1/hooks/register.ts`：工具註冊（`submit_plan`、`confirm_plan`、`record_cold_read`）、hook、規格檔保護、SPEC_TAIL 附加。
- `system1/hooks/plan.ts`：`ColdReadUnresolved`（`codex_argument`）、`validateColdRead`、`appendColdRead`、`Checks`。
- `system1/hooks/prompts.ts`：`SPEC_TAIL`。
- `system1/hooks/plan.test.ts`、`system1/hooks/register.test.ts`：`claude plugin test system1`（repo 根目錄）可在本機執行。
- `system1/.claude-plugin/plugin.json`、`.claude-plugin/marketplace.json`、`README.md`（三者在本份簡報撰寫時有使用者未提交的變更，須保留）。
- mod API 型別：`system1/.claude-plugin/types/claude-code/index.d.ts`（`$.process.run` 的 `ProcessRunInit`：`cwd`、`env`、`stdin`、`timeoutMs`，最長 10 分鐘）。
- 舊 `/ship` 的指令註冊範例：`git show 19338b5:ship/hooks/register.ts`；舊 Jev 呼叫範例：`git show c7cb9c9:system1/hooks/register.ts`。

## 不做的事

- 改動或取代 OpenAI 的 codex plugin。
- 儲存 API key（含 macOS Keychain）。
- 不可用時自動換家或自動改計費方式。
- 讓審查者讀取 repo。
- 改寫各 CLI 自己的設定檔或登入狀態。
- 用 Jev 做規格品質檢查或改寫 subagent 的 model。
- 遷移舊規格檔。

## 後續決定

後續決定（2026-12-02 使用者決定，取代「固定的 api 不詢問」）：規格固定的審查者（`checks.reviewer`）計費為 api、且該專案根目錄不在全域檔 `approved_api_projects` 時，執行前問一次；同意後寫入 `approved_api_projects` 再執行，其他答案、無法詢問或寫入失敗都不執行且 `checks.reviewer` 不變；已核准或固定為 sub 不問。改選＋api 與設定＋api 的行為不變（改選仍不寫核准）。另：內建審查者的登入探測判為未登入時，等 1500ms 重試一次（只限探測，審查執行仍不自動重試）。

## 取代的舊規格

無
