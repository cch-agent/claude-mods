// design.md「結構性補上 8 條已知缺口」的加測，以及 T6 工單檔尾的 3 組加測（不佔 R 編號）。
import { test, expect } from 'claude-code/testing'

import { chooseReviewer } from './reviewer-select'
import type { PinnedReviewer, RunInput, Settings } from './reviewer-types'
import {
  COLD, GLOBAL_FILE, HOME, MYCLI, PROJECT_FILE, TS_KEY, adjacent, configWrites, globalOf, jev, rowOf, run, setup, specOf,
  type Kit, type World,
} from './testkit'

const KEYS = { CODEX_API_KEY: 'ck', XAI_API_KEY: 'xk', GEMINI_API_KEY: 'gk', MY_KEY: 'mk', OPENAI_API_KEY: 'ok' }
const w = (o: World = {}): World => ({ env: KEYS, status: 'draft', ...o })
const only = (k: Kit) => {
  expect(k.spawns).toHaveLength(1)
  return k.spawns[0].argv
}
const slash = async ($: any, args: string): Promise<string> => ((await $.command.run({ command: 'reviewer', args })) as any).text as string
const waitSpawn = async (k: Kit) => {
  for (let i = 0; i < 300 && k.spawns.length === 0; i++) await new Promise(r => setTimeout(r, 10))
  expect(k.spawns).toHaveLength(1)
}

// ───────────────────────── 缺口 1：第 2–5 輪訂閱（固定的 sub 一律走訂閱前綴） ─────────────────────────

const SUBS: [string, PinnedReviewer, World, string[]][] = [
  ['codex', { reviewer: 'codex', billing: 'sub' }, { g: { reviewer: 'codex', billing: 'api' } }, ['env', '-u', 'CODEX_API_KEY', '-u', 'OPENAI_API_KEY', 'codex', 'exec']],
  ['grok', { reviewer: 'grok', billing: 'sub' }, { g: { reviewer: 'codex', billing: 'api' } }, ['env', '-u', 'XAI_API_KEY', '-u', 'GROK_CODE_XAI_API_KEY', 'grok']],
  ['gemini', { reviewer: 'gemini', billing: 'sub' }, { g: { reviewer: 'codex', billing: 'api' } }, ['env', '-u', 'GEMINI_API_KEY', 'agy']],
  ['mycli', { reviewer: 'mycli', billing: 'sub' }, { g: { reviewer: 'codex', billing: 'api', custom: MYCLI } }, ['env', '-u', 'MY_KEY', 'mycli', '-p']],
]
for (const [name, pin, world, prefix] of SUBS) {
  test(`缺口 1：${name} 固定為 sub、全域檔改為 codex＋api 且各 key 都有值 → argv 前綴為訂閱模式`, async ($, on) => {
    const k = await setup($, on, w({ ...world, pin }))
    await run($, COLD)
    expect(only(k).slice(0, prefix.length)).toEqual(prefix)
  })
}
test('缺口 1：固定為 gemini＋sub、agy settings.json 的 modelProvider 為 gemini → 不執行、回報原因', async ($, on) => {
  const k = await setup($, on, w({ pin: { reviewer: 'gemini', billing: 'sub' }, agy: { modelProvider: 'gemini' } }))
  const r = await run($, COLD)
  expect(r.startsWith('審查失敗：')).toBe(true)
  expect(r).toContain('modelProvider')
  expect(k.spawns).toHaveLength(0)
})
test("缺口 1：固定為 gemini＋sub、agy settings.json 沒有 modelProvider → argv 不含 '--settings'", async ($, on) => {
  const k = await setup($, on, w({ pin: { reviewer: 'gemini', billing: 'sub' }, agy: { other: 1 } }))
  await run($, COLD)
  expect(only(k)).not.toContain('--settings')
})

// ───────────────────────── 缺口 2：其他 kind 不受固定綁住（chooseReviewer 單測） ─────────────────────────

const S: Settings = { reviewer: 'codex', billing: 'api', model: 'm1', projectEffective: false, custom: {}, tiers: {}, approved: [] }
for (const kind of ['discussion', 'code_review'] as const) {
  const input: RunInput = { kind, purpose: 'p', content: 'c' }
  test(`缺口 2：${kind} 沒有固定 → model 取設定的 m1`, () => {
    const r = chooseReviewer(input, undefined, S)
    expect(r.ok && r.choice).toEqual({ reviewer: 'codex', billing: 'api', model: 'm1', source: 'settings' })
  })
  test(`缺口 2：${kind} 沒有固定 → billing 取設定的 api`, () => {
    const r = chooseReviewer(input, undefined, { ...S, billing: 'api', model: undefined })
    expect(r.ok && r.choice.billing).toBe('api')
    expect(r.ok && r.choice.source).toBe('settings')
  })
}
test('缺口 2：有固定時 chooseReviewer 照抄固定的 model、effort', () => {
  const r = chooseReviewer({ kind: 'cold_read', purpose: 'p', content: 'c' }, { reviewer: 'grok', billing: 'sub', model: 'm9', effort: 'high' }, S)
  expect(r.ok && r.choice).toEqual({ reviewer: 'grok', billing: 'sub', model: 'm9', effort: 'high', source: 'pinned' })
})

// ───────────────────────── 缺口 3：第 2 輪旗標（固定的 model、effort 帶進各家 argv） ─────────────────────────

const MYCLI2 = { mycli: { sub: ['mycli', '--model', '{model}', '--effort', '{effort}', '{prompt}'], prompt: 'arg' } }
const FLAGS: [string, World, [string, string][], string[]][] = [
  ['codex', {}, [['-m', 'm9'], ['-c', 'model_reasoning_effort=high']], []],
  ['grok', {}, [['-m', 'm9'], ['--reasoning-effort', 'high']], []],
  ['gemini', {}, [['--model', 'm9']], ['high']],
  ['mycli', { g: { custom: MYCLI2 } }, [['--model', 'm9'], ['--effort', 'high']], []],
]
for (const [name, world, adj, absent] of FLAGS) {
  test(`缺口 3：${name} 固定了 model m9、effort high → argv 帶出對應旗標`, async ($, on) => {
    const k = await setup($, on, w({ ...world, pin: { reviewer: name, billing: 'sub', model: 'm9', effort: 'high' } }))
    await run($, COLD)
    const argv = only(k)
    for (const [a, b] of adj) expect(adjacent(argv, a, b)).toBe(true)
    for (const x of absent) expect(argv).not.toContain(x)
  })
}

// ───────────────────────── 缺口 4：同意時只多寫 approved_api_projects ─────────────────────────

test("缺口 4：全域檔不存在、專案檔 api、答同意 → 全域檔內容恰為 {approved_api_projects:[root]}", async ($, on) => {
  const k = await setup($, on, w({ p: { billing: 'api' } }))
  await run($, { kind: 'discussion' })
  expect(k.files.has(GLOBAL_FILE)).toBe(true)
  expect(globalOf(k)).toEqual({ approved_api_projects: ['/repo'] })
  expect(k.wrote.filter(x => x.path === GLOBAL_FILE)).toHaveLength(1)
})

// ───────────────────────── 缺口 5：同意之後的 Jev ─────────────────────────

test('缺口 5：專案檔 codex＋api 答同意後 Jev 0.9 → 執行 deep 檔位', async ($, on) => {
  const k = await setup($, on, w({ env: { ...KEYS, ...TS_KEY }, p: { billing: 'api' }, ...jev(0.9) }))
  await run($, COLD)
  expect(k.asked).toHaveLength(1)
  expect(k.fetches).toHaveLength(1)
  expect(adjacent(only(k), '-m', 'gpt-6.2-astra')).toBe(true)
  expect(specOf(k).checks.reviewer).toMatchObject({ model: 'gpt-6.2-astra', effort: 'high' })
})
test('缺口 5：同意前不送 TypeSafe（使用者拒絕 → fetch 0 次）', async ($, on) => {
  const k = await setup($, on, w({ env: { ...KEYS, ...TS_KEY }, p: { billing: 'api' }, answer: '不同意', ...jev(0.9) }))
  await run($, COLD)
  expect(k.fetches).toHaveLength(0)
})

// ───────────────────────── 缺口 6：三種 kind 都寫核准 ─────────────────────────

for (const kind of ['discussion', 'code_review'] as const) {
  test(`缺口 6：${kind}、專案檔 api 未核准、答同意 → 全域檔 approved_api_projects 含專案根目錄`, async ($, on) => {
    const k = await setup($, on, w({ p: { billing: 'api' } }))
    await run($, { kind })
    expect(globalOf(k).approved_api_projects).toEqual(['/repo'])
  })
}

// ───────────────────────── 缺口 7：另一種計費的狀態列整行比對 ─────────────────────────

test('缺口 7（R55b 情境）：grok＋sub 未登入 → 失敗回傳的 grok、codex、gemini 列整行相符', async ($, on) => {
  await setup($, on, w({ env: {}, g: { reviewer: 'grok' }, grokIn: false }))
  const r = await run($)
  expect(r.startsWith('審查失敗：')).toBe(true)
  expect(rowOf(r, 'grok')).toBe('- grok：sub 不可用（未登入）、api 不可用（缺 XAI_API_KEY）')
  expect(rowOf(r, 'codex')).toBe('- codex：sub 可用、api 不可用（缺 CODEX_API_KEY）')
  expect(rowOf(r, 'gemini')).toBe('- gemini：sub 可用、api 不可用（缺 GEMINI_API_KEY）')
})
test('缺口 7（R55d 情境）：codex＋api、CODEX_API_KEY 未設 → codex 列顯示 sub 可用、api 缺 CODEX_API_KEY', async ($, on) => {
  await setup($, on, w({ env: {}, g: { billing: 'api' } }))
  const r = await run($)
  expect(r.startsWith('審查失敗：')).toBe(true)
  expect(rowOf(r, 'codex')).toBe('- codex：sub 可用、api 不可用（缺 CODEX_API_KEY）')
})

// ───────────────────────── 缺口 8：壞專案檔的顯示（/reviewer 也走 loadSettings） ─────────────────────────

test("缺口 8：專案檔為 '{' → /reviewer 顯示專案檔錯誤與路徑，不顯示生效設定", async ($, on) => {
  await setup($, on, w({ p: '{' }))
  const t = await slash($, '')
  expect(t).toContain('專案檔')
  expect(t).toContain(PROJECT_FILE)
  expect(t).not.toContain('生效設定')
  expect(t).toContain('各家可用狀態')
})
test("缺口 8：專案檔 billing 為 'free' → /reviewer 顯示錯誤，不顯示生效設定", async ($, on) => {
  await setup($, on, w({ p: { billing: 'free' } }))
  const t = await slash($, '')
  expect(t).toContain('billing')
  expect(t).toContain(PROJECT_FILE)
  expect(t).not.toContain('生效設定')
})
test('缺口 8：兩檔皆無 → /reviewer 顯示預設的生效設定 codex、sub', async ($, on) => {
  await setup($, on, w())
  expect(await slash($, '')).toContain('生效設定：reviewer=codex、billing=sub')
})

// ───────────────────────── 檔尾加測 1：第 1 輪 cold_read 執行期間規格被動 ─────────────────────────

const SUBMIT = 'mcp__system1__submit_plan'
const CONFIRM = 'mcp__system1__confirm_plan'
const resubmit = (o: Record<string, unknown> = {}) => ({
  tool: SUBMIT, spec_id: 'spec1', slug: 'x', intent: '重送', requirements: [{ id: 'R1', text: '重送後的條目', verify_by: 'test' }], out_of_scope: [], ...o,
})
/** 第 1 輪冷讀停在 spawn 之前；執行 act 後才放行，回傳工具文字 */
async function during($: any, on: any, world: World, act: () => Promise<unknown>) {
  let release!: () => void
  const gate = new Promise<void>(r => (release = r))
  const k = await setup($, on, w({ ...world, gate }))
  const p = run($, COLD)
  await waitSpawn(k)
  await act()
  release()
  return { k, r: await p }
}

test('加測：第 1 輪 cold_read 執行期間 draft 規格重送 submit_plan → 仍成功固定，且保留重送的內容', async ($, on) => {
  const { k, r } = await during($, on, { status: 'draft' }, () => $.tool.call(resubmit() as any))
  expect(r.startsWith('審查者：')).toBe(true)
  const s = specOf(k)
  expect(s.checks.reviewer).toMatchObject({ reviewer: 'codex', billing: 'sub' })
  expect(s.requirements[0].text).toBe('重送後的條目')
  expect(s.status).toBe('draft')
})
test('加測：第 1 輪 cold_read 執行期間 confirm_plan 答「修改」→ 拒寫 checks.reviewer', async ($, on) => {
  const { k, r } = await during($, on, { status: 'draft', answer: '修改' }, () => $.tool.call({ tool: CONFIRM, spec_id: 'spec1' } as any))
  expect(r.startsWith('審查失敗：')).toBe(true)
  expect(r).toContain('未能固定審查者')
  expect(r).toContain('結論：同意') // 審查者的輸出仍附上
  expect(specOf(k).checks.reviewer).toBeUndefined()
})
for (const status of ['confirmed', 'superseded']) {
  test(`加測：第 1 輪 cold_read 執行期間 ${status} 規格重送 submit_plan → 拒寫 checks.reviewer`, async ($, on) => {
    const { k, r } = await during($, on, { status }, () => $.tool.call(resubmit() as any))
    expect(r.startsWith('審查失敗：')).toBe(true)
    expect(r).toContain('未能固定審查者')
    expect(specOf(k).checks.reviewer).toBeUndefined()
    expect(specOf(k).status).toBe('draft')
  })
}
test('加測：同規格已有 cold_read 在執行 → 第二個 cold_read 回報錯誤、不執行；結束後可再呼叫', async ($, on) => {
  let release!: () => void
  const gate = new Promise<void>(r => (release = r))
  const k = await setup($, on, w({ gate, g: { reviewer: 'grok' } }))
  const first = run($, COLD)
  await waitSpawn(k)
  const second = await run($, COLD)
  expect(second.startsWith('錯誤：')).toBe(true)
  expect(k.spawns).toHaveLength(1)
  release()
  expect((await first).startsWith('審查者：')).toBe(true)
  const third = await run($, COLD)
  expect(third.startsWith('審查者：grok')).toBe(true)
  expect(k.spawns).toHaveLength(2)
})

// ───────────────────────── 檔尾加測 3：git root 等於 HOME ─────────────────────────

test('加測：git root 等於 HOME 時 /reviewer grok sub --project → 不寫檔、說明不適用', async ($, on) => {
  const k = await setup($, on, w({ gitRoot: HOME }))
  const t = await slash($, 'grok sub --project')
  expect(t).toContain('--project')
  expect(t).toContain('未寫入')
  expect(k.wrote).toHaveLength(0)
  expect(configWrites(k)).toBe(0)
})
test('加測：git root 等於 HOME 時 /reviewer grok sub（不帶 --project）→ 寫全域檔', async ($, on) => {
  const k = await setup($, on, w({ gitRoot: HOME }))
  await slash($, 'grok sub')
  expect(k.wrote.map(x => x.path)).toEqual([GLOBAL_FILE])
})
