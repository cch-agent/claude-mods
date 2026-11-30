# cch

Claude Code mods（hooks plugins）。

- `grill-choices`：`/grill-with-docs` 的提問改成 AskUserQuestion 選擇題，可自行輸入。
- `action-chips`：每次回覆後在輸入框上方排出小框框——回覆中的檔案與網址點了開啟（可執行檔只在 Finder 顯示）、指令點了複製；標籤由 haiku 寫成「這是什麼」（如 web demo、部署指令），依回覆順序由左至右、過長換行。
- `system1`：hook，派 sub-agent（Agent 工具）前自動決定 `model`；名稱含 `grill` 或 `plan` 的 skill（如 `/grilling`、`/grill-with-docs`）收尾時，會問是否把結論拆成原子規格條目，由 `system1:planner`（opus）寫入 `context/specs/<id>.json`；拆題後由主 session 以 Codex（ChatGPT 訂閱）冷讀簡報與規格，使用者確認後生效。不再需要任何 API key，改用本機已登入的 Codex。可用 `/plugin disable system1@cch` 關閉、`/plugin enable system1@cch` 開啟。隱私：冷讀時，需求簡報與規格內容會送到 Codex（OpenAI）。

## 安裝

```
/plugin marketplace add cch-agent/claude-mods
/plugin install grill-choices@cch
/plugin install action-chips@cch
/plugin install system1@cch
/reload-plugins
```

> marketplace 名稱為 `cch`（見 `.claude-plugin/marketplace.json`），安裝與解除安裝都用 `@cch`。從舊名 `my-mods` 遷移：先 `/plugin uninstall <mod>@my-mods`、`/plugin marketplace remove my-mods`，再依上方步驟重裝。
