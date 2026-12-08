import { test, expect } from 'claude-code/testing'
import { SPEC_TAIL } from './prompts'

// SPEC_TAIL 的第 5 步（冷讀討論）區段
const step5 = SPEC_TAIL.slice(SPEC_TAIL.indexOf('5. 冷讀討論'), SPEC_TAIL.indexOf('6. 全部簡報都走完第 5 步'))

test('R42：SPEC_TAIL 不含 codex exec', () => {
  expect(SPEC_TAIL).not.toContain('codex exec')
})

test('第 5 步區段存在', () => {
  expect(step5.length).toBeGreaterThan(100)
})

const has: [string, string[]][] = [
  ['R42c：第 5 步呼叫 mcp__system1__run_reviewer，kind 為 cold_read', ['mcp__system1__run_reviewer', 'cold_read']],
  ['R42d：第 5 步列出 content 的組成', ['簡報全文', '規格全文', '三項檢查', '前幾輪意見與回覆']],
  ['R42e：保留三項檢查', ['偏離本意', '沒有 context 的 agent 會誤會', '驗收條件模糊']],
  ['R42f：保留三種處置', ['自己改簡報', '重派 `system1:planner`', '回覆理由給審查者']],
  ['R42g：冷讀最多 3 輪', ['最多 3 輪', '第 3 輪結束仍未同意', '直接進第 6 步問使用者']],
  ['R42h：保留輪數規則', ['重派 planner、重送規格，輪數續算', '使用者在第 6 步要求修改', '從第 1 輪重算']],
  ['R42m：呼叫時傳 kind、purpose、content、spec_id、item_count', ['kind', 'purpose', 'content', 'spec_id', 'item_count']],
]
for (const [name, words] of has) {
  test(name, () => {
    for (const w of words) expect(step5, w).toContain(w)
  })
}

test('R42b：第 5 步以「審查者」稱呼審閱方，不以 Codex 稱呼', () => {
  expect(step5).toContain('審查者')
  expect(step5.toLowerCase()).not.toContain('codex')
})

test('R42i：第 1 輪審查者不可用時，用 AskUserQuestion 列出可用審查者或結束', () => {
  const line = SPEC_TAIL.split('\n').find(l => l.includes('用 AskUserQuestion 列出可用的審查者'))!
  expect(line).toContain('結束')
  expect(SPEC_TAIL).toContain('第 1 輪：')
})

test('R42j：第 2–3 輪審查者不可用時停下、規格維持 draft、保留已完成輪次', () => {
  const line = SPEC_TAIL.split('\n').find(l => l.includes('第 2–3 輪：停下'))!
  expect(line).toContain('規格維持 draft')
  expect(line).toContain('保留已完成的輪次')
})

test('R42k：恢復後從下一輪續跑、審查者不變', () => {
  expect(SPEC_TAIL).toContain('恢復後從下一輪續跑，審查者不變')
})

test('R42l：第 1 輪改選的審查者以 reviewer、billing 欄位傳入', () => {
  expect(SPEC_TAIL).toMatch(/改選[^\n]*reviewer、billing 欄位傳入/)
})

test('R42n：可用的審查者清單取自 run_reviewer 的失敗回傳', () => {
  expect(SPEC_TAIL).toContain('可用的審查者清單取自 run_reviewer 的失敗回傳')
})

test('R42o：改選選項把家與計費方式一起列（grok 訂閱、gemini API）', () => {
  expect(SPEC_TAIL).toContain('把家與計費方式一起列')
  expect(SPEC_TAIL).toContain('「grok 訂閱」「gemini API」')
})

test('R42p：改選選項只列可用的家與計費組合', () => {
  expect(SPEC_TAIL).toContain('只列可用的家與計費組合')
})
