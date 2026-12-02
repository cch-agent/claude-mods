# cch

Claude Code mods（hooks plugins）。

- `grill-choices`：`/grill-with-docs` 的提問改成 AskUserQuestion 選擇題，可自行輸入。
- `action-chips`：每次回覆後在輸入框上方排出小框框——回覆中的檔案與網址點了開啟（可執行檔只在 Finder 顯示）、指令點了複製；標籤由 haiku 寫成「這是什麼」（如 web demo、部署指令），依回覆順序由左至右、過長換行。
- `system1`：hook，名稱含 `grill` 或 `plan` 的 skill（如 `/grilling`、`/grill-with-docs`）收尾時，會問是否把結論拆成原子規格條目：需求簡報寫到 `context/briefs/`，由 `system1:planner`（opus）寫入 `context/specs/<id>.json`；拆題後由主 session 以審查者（預設 Codex／ChatGPT 訂閱，可切換為 grok、gemini 或自訂 CLI，訂閱或 API 計費）冷讀簡報與規格，使用者確認後生效。可用 `/plugin disable system1@cch` 關閉、`/plugin enable system1@cch` 開啟。隱私：冷讀的需求簡報與規格內容，以及主 session 以 `run_reviewer` 發起的架構討論與臨時 code review 的內容，都會送到選定的審查者（Codex／OpenAI、grok／xAI、gemini／Google 或你自訂的 CLI）。
  - 切換審查者：`/reviewer <家> <sub|api> [model] [--project]`，家為 `codex`、`grok`、`gemini` 或全域檔 `custom` 內的名稱；不帶參數顯示生效設定與各家 sub／api 的可用狀態。預設寫全域檔 `~/.claude/reviewer.json`，加 `--project` 只寫 `<git root>/.claude/reviewer.json`（專案檔只認 `reviewer`、`billing`、`model`；git root 為 `$HOME` 時視同全域檔，`--project` 會被拒絕）。未給 model 會清除該層的 `model`。專案設定選到 `api` 時，首次會問一次，同意後把專案根目錄記進全域檔的 `approved_api_projects`；規格固定為 `api` 計費而專案未核准時，每個專案同樣問一次（同意會記住）。內建審查者的登入探測判為未登入時會等 1.5 秒重試一次（憑證可能正在換新；審查執行本身不自動重試）。審查者不可用時停下讓你選，不自動換家或改計費。
  - Jev 的用途：只在沒有指定 model 時，用 TypeSafe Jev 挑 `fast` 或 `deep` 檔位（`tiers` 可在全域檔覆寫）。Jev 只收到任務類型、目的、條目數、內容長度四項摘要，不收簡報、規格或審查內容；機率 ≥ 0.5 選 `deep`。需要 `TYPESAFE_API_KEY`；沒有 key、3 秒逾時、錯誤或回應格式不符時，不帶 model 與 effort，用該 CLI 的預設。
  - 自訂 CLI（只認全域檔）：
    ```json
    {
      "reviewer": "mytool",
      "billing": "sub",
      "custom": {
        "mytool": {
          "sub": ["mytool", "review", "--model", "{model}", "--effort", "{effort}"],
          "api": ["mytool", "review", "--api", "--model", "{model}"],
          "prompt": "stdin",
          "api_key_env": "MYTOOL_API_KEY"
        }
      },
      "tiers": { "mytool": { "fast": { "model": "small" }, "deep": { "model": "large", "effort": "high" } } }
    }
    ```
    `prompt` 為 `stdin`、`arg`（argv 要含 `{prompt}`）或 `file`（argv 要含 `{prompt_file}`）；不經 shell。model 或 effort 沒有值時，含該佔位的元素會移除，若前一個元素以 `-` 開頭也一併移除。限制：選填佔位請寫成兩個元素（`"--model", "{model}"`），不要寫成 `--model={model}`，否則前一個旗標可能被誤刪；`api` 計費須設定 `api_key_env`；自訂名稱不可與內建三家相同。
  - 限制：gemini 與 `prompt` 為 `arg` 的自訂 CLI，內容放在命令列參數，受作業系統長度上限限制（macOS 約 1MB 含環境變數、Linux 單一參數約 128KB），超過時啟動失敗並回報審查失敗，不支援任意長度。逾時 30 分鐘；子程序若忽略 SIGTERM 或已 fork 孫程序，無法強制結束。
  - 未驗證（假設）：grok 的 API 模式沒有真 key 可測（假 key 只得到「Not signed in」），尚未驗證。

## 安裝

```
/plugin marketplace add cch-agent/claude-mods
/plugin install grill-choices@cch
/plugin install action-chips@cch
/plugin install system1@cch
/reload-plugins
```

> marketplace 名稱為 `cch`（見 `.claude-plugin/marketplace.json`），安裝與解除安裝都用 `@cch`。從舊名 `my-mods` 遷移：先 `/plugin uninstall <mod>@my-mods`、`/plugin marketplace remove my-mods`，再依上方步驟重裝。
