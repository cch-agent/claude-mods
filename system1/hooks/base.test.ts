import { test, expect } from 'claude-code/testing'

import { envPrefix } from './reviewer-cli'
import { RUN_DESCRIPTION, RUN_SCHEMA } from './reviewer-tool'
import { BUILTINS, CLI, DEFAULT_TIERS, TIMEOUT_MS } from './reviewer-types'
import { bumpPinEpoch, pinEpoch, resetPin } from './spec-store'
import type { Spec } from './plan'
import { kit } from './testkit'

test('R5：run_reviewer 的 kind enum 為 cold_read、discussion、code_review', () => {
  expect((RUN_SCHEMA.properties.kind as any).enum).toEqual(['cold_read', 'discussion', 'code_review'])
})

test('R5b：description 寫明架構討論用 discussion', () => {
  expect(RUN_DESCRIPTION).toContain('架構討論用 discussion')
})

test('R5c：description 寫明臨時 code review 用 code_review', () => {
  expect(RUN_DESCRIPTION).toContain('臨時 code review 用 code_review')
})

test('R5d：description 寫明需要外部審查者意見時呼叫 run_reviewer', () => {
  expect(RUN_DESCRIPTION).toContain('需要外部審查者意見時呼叫 run_reviewer')
})

test('R6：inputSchema 的 required 為 kind、purpose、content', () => {
  expect(RUN_SCHEMA.required).toEqual(['kind', 'purpose', 'content'])
})

test('R6b：inputSchema 含選填 spec_id（字串）、item_count（整數）', () => {
  expect(RUN_SCHEMA.properties.spec_id.type).toBe('string')
  expect(RUN_SCHEMA.properties.item_count.type).toBe('integer')
  expect(RUN_SCHEMA.required).not.toContain('spec_id')
  expect(RUN_SCHEMA.required).not.toContain('item_count')
})

test('R39：inputSchema 含選填 reviewer、billing，說明只供冷讀第 1 輪改選', () => {
  expect(RUN_SCHEMA.required).not.toContain('reviewer')
  expect(RUN_SCHEMA.required).not.toContain('billing')
  expect(RUN_SCHEMA.properties.reviewer.description).toContain('只供冷讀第 1 輪改選')
  expect(RUN_SCHEMA.properties.billing.description).toContain('只供冷讀第 1 輪改選')
})

test('基座：envPrefix 對有／無變數的輸出', () => {
  expect(envPrefix(['A', 'B'])).toEqual(['env', '-u', 'A', '-u', 'B'])
  expect(envPrefix([])).toEqual([])
})

test('基座：內建三家與表格完整', () => {
  expect([...BUILTINS]).toEqual(['codex', 'grok', 'gemini'])
  expect(CLI.gemini.exe).toBe('agy')
  expect(CLI.codex.unset).toEqual(['CODEX_API_KEY', 'OPENAI_API_KEY'])
  expect(CLI.grok.loggedIn({ exitCode: 0, stdout: '', stderr: 'logged in with x' })).toBe(true)
  expect(CLI.codex.loggedIn({ exitCode: 0, stdout: 'Logged in using ChatGPT', stderr: '' })).toBe(true)
  expect(CLI.gemini.loggedIn({ exitCode: 1, stdout: '', stderr: '' })).toBe(false)
  expect(DEFAULT_TIERS.grok.deep).toEqual({ model: 'grok-4.7', effort: 'xhigh' })
  expect(TIMEOUT_MS).toBe(30 * 60 * 1000)
})

const SPEC = { schema: 1, id: 'x', status: 'draft', created_at: '', intent: '', requirements: [], out_of_scope: [], open_questions: [], checks: { round: 1, revision: 1, agent: 'main', layer2: {}, reviewer: { reviewer: 'codex', billing: 'sub' } } } as Spec

test('基座：resetPin 回傳去掉 checks.reviewer 的新物件、不改輸入', () => {
  const r = resetPin(SPEC)
  expect(r.checks.reviewer).toBeUndefined()
  expect(r.checks.round).toBe(1)
  expect(SPEC.checks.reviewer).toBeDefined()
})

test('基座：pinEpoch 隨 bumpPinEpoch 遞增、各規格獨立', () => {
  const a = pinEpoch('e-a')
  bumpPinEpoch('e-a')
  bumpPinEpoch('e-a')
  expect(pinEpoch('e-a')).toBe(a + 2)
  expect(pinEpoch('e-b')).toBe(0)
})

// 備註：kit 的 mktemp／printenv／spawn 夾具要經 `$.process.*` 才能驗證；宿主只放行 hooks 模組靜態掃描得到的呼叫，
// T1 的骨架沒有這些呼叫，所以那幾個夾具由 T4／T5 在 execute 接上後的 kit 測試驗證。

test('testkit：session.start 後記錄註冊的工具與指令', async ($, on) => {
  const k = kit(on)
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/repo' } as any)
  expect(k.registered.tools.map(t => t.name)).toContain('run_reviewer')
  expect(k.registered.commands.map(c => c.name)).toEqual(['reviewer'])
})
