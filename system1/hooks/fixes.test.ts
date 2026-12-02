// T8 code review 修正：非 R 編號的補強測試（名稱以「T8-n」開頭，n 為工單項次）。
import { test, expect } from 'claude-code/testing'

import { SPEC_TAIL } from './prompts'
import { buildInvocation, type RunFiles } from './reviewer-cli'
import { COLD, GLOBAL_FILE, MYCLI, PROJECT_FILE, AGY_FILE, SPEC_FILE, TS_KEY, configWrites, jev, rowOf, run, setup, specOf, specWrites } from './testkit'

const failure = (r: string) => expect(r.startsWith('審查失敗：')).toBe(true)
const inputError = (r: string) => expect(r.startsWith('錯誤：')).toBe(true)
const F: RunFiles = { prompt: '/io/prompt.md', out: '/io/out.txt', missingAuth: '/io/no-auth.json' }
const reviewerCmd = async ($: any, args: string): Promise<string> => ((await $.command.run({ command: 'reviewer', args })) as any).text as string

// ───────────────────────── 1：readText 只把 ENOENT／ENOTDIR 當不存在 ─────────────────────────

test('T8-1：專案檔 stat 失敗 EACCES → 輸入錯誤、不改用全域設定執行', async ($, on) => {
  const k = await setup($, on, { g: { reviewer: 'grok' }, p: { reviewer: 'codex' }, statFail: p => (p === PROJECT_FILE ? 'EACCES' : undefined) })
  const r = await run($)
  inputError(r)
  expect(r).toContain(PROJECT_FILE)
  expect(k.spawns).toHaveLength(0)
})
test('T8-1b：專案檔 stat 失敗 ENOTDIR → 視為不存在，用全域設定執行', async ($, on) => {
  const k = await setup($, on, { g: { reviewer: 'grok' }, statFail: p => (p === PROJECT_FILE ? 'ENOTDIR' : undefined) })
  await run($)
  expect(k.spawns[0].argv).toContain('grok')
})
test('T8-1c：核准寫入前重讀全域檔失敗 EACCES → 不寫全域檔、不執行', async ($, on) => {
  const k = await setup($, on, {
    g: { custom: MYCLI },
    p: { reviewer: 'codex', billing: 'api' },
    env: { CODEX_API_KEY: 'k' },
    statFail: (p, n) => (p === GLOBAL_FILE && n === 2 ? 'EACCES' : undefined),
  })
  const r = await run($)
  failure(r)
  expect(r).toContain('無法記錄核准')
  expect(configWrites(k)).toBe(0)
  expect(k.spawns).toHaveLength(0)
})
test('T8-1d：/reviewer 時全域檔 stat 失敗 EACCES → 不寫檔、回報讀不到', async ($, on) => {
  const k = await setup($, on, { noSpec: true, statFail: p => (p === GLOBAL_FILE ? 'EACCES' : undefined) })
  const out = await reviewerCmd($, 'grok sub')
  expect(configWrites(k)).toBe(0)
  expect(out).toContain('讀不到')
})

// ───────────────────────── 2：agy settings.json ─────────────────────────

test('T8-2：agy settings.json stat 失敗 EACCES → gemini sub 不可用並附原因、不執行', async ($, on) => {
  const k = await setup($, on, { g: { reviewer: 'gemini' }, statFail: p => (p === AGY_FILE ? 'EACCES' : undefined) })
  const r = await run($)
  failure(r)
  expect(k.spawns).toHaveLength(0)
  const row = rowOf(r, 'gemini')!
  expect(row).toContain('sub 不可用')
  expect(row).toContain('EACCES')
})

// ───────────────────────── 3：item_count ─────────────────────────

test('T8-3：discussion 帶 item_count 7 → 送給 Jev 的條目數為 7', async ($, on) => {
  const k = await setup($, on, { env: TS_KEY, ...jev(0.1), noSpec: true })
  await run($, { kind: 'discussion', item_count: 7 })
  expect(JSON.parse(k.fetches[0].init.body).state.item_count).toBe(7)
})
test('T8-3b：code_review 帶 item_count 7 → 送給 Jev 的條目數為 7', async ($, on) => {
  const k = await setup($, on, { env: TS_KEY, ...jev(0.1), noSpec: true })
  await run($, { kind: 'code_review', item_count: 7 })
  expect(JSON.parse(k.fetches[0].init.body).state.item_count).toBe(7)
})
for (const bad of ['x', -1, 1.5, null]) {
  test(`T8-3c：discussion 的 item_count 為 ${JSON.stringify(bad)} → 輸入錯誤、不執行`, async ($, on) => {
    const k = await setup($, on, { noSpec: true })
    inputError(await run($, { kind: 'discussion', item_count: bad }))
    expect(k.spawns).toHaveLength(0)
  })
}

// ───────────────────────── 4：expand ─────────────────────────

const tmpl = (argv: string[]) => ({ sub: argv, prompt: 'arg' as const })
const ch = (model?: string) => ({ reviewer: 'x', billing: 'sub' as const, source: 'settings' as const, ...(model ? { model } : {}) })
test('T8-4：前一元素以 - 開頭但本身含佔位 → 只移除缺值的元素，前一元素保留', () => {
  const inv = buildInvocation(ch(), tmpl(['x', '--flag={prompt}', '{model}']), 'P', F)
  expect(inv.argv).toEqual(['x', '--flag=P'])
})
test('T8-4b：model 有值、effort 缺值而同一元素被移除 → applied 不含 model', () => {
  const inv = buildInvocation(ch('m'), tmpl(['x', '{prompt}', '{model}{effort}']), 'P', F)
  expect(inv.argv).toEqual(['x', 'P'])
  expect(inv.applied).toEqual({})
})

// ───────────────────────── 5：judge 用遮蔽前文字 ─────────────────────────

test('T8-5：key 值恰為結論行文字 → 仍以未遮蔽文字判定成功，輸出已遮蔽', async ($, on) => {
  const k = await setup($, on, { g: { reviewer: 'grok' }, status: 'draft', env: { CODEX_API_KEY: '結論：同意' }, reply: { stdout: '意見\n結論：同意' } })
  const r = await run($, COLD)
  expect(r.startsWith('審查者：')).toBe(true)
  expect(r).not.toContain('結論：同意')
  expect(specOf(k).checks.reviewer).toBeDefined()
})

// ───────────────────────── 6：realPath ─────────────────────────

test('T8-6：取不到 realPath → 失敗、不執行、仍清理', async ($, on) => {
  const k = await setup($, on, { g: { reviewer: 'grok' }, noRealPath: true })
  failure(await run($))
  expect(k.spawns).toHaveLength(0)
  expect(k.removed).toEqual(['/tmp/s1-1', '/tmp/s1-2'])
})

// 7（固定前被中斷）：測試環境無法在特定時機中斷 tool.call 的 signal（$.tool.call 無 signal 選項、測試的 hook 不得呼叫 $.fs），無自動測試。

// ───────────────────────── 8、9：失敗末段與 prompt 檔 ─────────────────────────

test('T8-8：退出碼 0 但判定失敗 → 末段含 stdout、stderr、out，且先遮蔽', async ($, on) => {
  await setup($, on, { noSpec: true, env: { CODEX_API_KEY: 'sekret' }, reply: { out: '', stdout: 'OUT-PART', stderr: 'ERR-PART sekret' } })
  const r = await run($)
  failure(r)
  expect(r).toContain('OUT-PART')
  expect(r).toContain('ERR-PART ***')
  expect(r).not.toContain('sekret')
})
test('T8-9：寫 prompt 檔失敗 → 回失敗原因與狀態表、不是內部錯誤、仍清理', async ($, on) => {
  const k = await setup($, on, { g: { reviewer: 'grok' }, writeFail: p => (p.endsWith('/prompt.md') ? 'EACCES' : undefined) })
  const r = await run($)
  failure(r)
  expect(r).toContain('EACCES')
  expect(r).toContain('各審查者可用狀態')
  expect(k.spawns).toHaveLength(0)
  expect(k.removed).toEqual(['/tmp/s1-1', '/tmp/s1-2'])
})

// ───────────────────────── 10、18：未能固定審查者 ─────────────────────────

const OTHER_PIN = { reviewer: 'grok', billing: 'sub' }
const swapPin = (k: any) => {
  const s = JSON.parse(k.files.get(SPEC_FILE))
  s.checks.reviewer = OTHER_PIN
  k.files.set(SPEC_FILE, JSON.stringify(s))
}
test('T8-18：審查期間另一 session 固定了不同審查者 → 不覆寫、回報未能固定', async ($, on) => {
  const k = await setup($, on, { status: 'draft', onRead: (p, kk) => p.endsWith('/out.txt') && swapPin(kk) })
  const r = await run($, COLD)
  failure(r)
  expect(r).toContain('未能固定審查者')
  expect(specOf(k).checks.reviewer).toEqual(OTHER_PIN)
  expect(specWrites(k)).toBe(0)
})
test('T8-10：未能固定審查者 → 附狀態表，輸出末段最多 2000 字', async ($, on) => {
  await setup($, on, {
    status: 'draft',
    reply: { out: 'x'.repeat(5000) + '\n結論：同意' },
    onRead: (p, kk) => p.endsWith('/out.txt') && swapPin(kk),
  })
  const r = await run($, COLD)
  expect(r).toContain('各審查者可用狀態')
  const seg = r.split('輸出末段：\n')[1].split('\n\n各審查者可用狀態')[0]
  expect(seg.length).toBeLessThanOrEqual(2000)
})

// ───────────────────────── 11：/reviewer 的可用值 ─────────────────────────

test('T8-11：用法錯誤的可用的家含自訂名稱', async ($, on) => {
  await setup($, on, { noSpec: true, g: { custom: MYCLI } })
  expect(await reviewerCmd($, 'grok')).toContain('mycli')
})
for (const [name, bad] of [['billing', { billing: 'free' }], ['reviewer', { reviewer: 'zzz' }], ['tiers', { tiers: 5 }]] as const) {
  test(`T8-11b：全域 ${name} 不合法 → 顯示狀態仍列合法自訂 CLI`, async ($, on) => {
    await setup($, on, { noSpec: true, g: { custom: MYCLI, ...bad } })
    const out = await reviewerCmd($, '')
    expect(out).toContain(GLOBAL_FILE)
    expect(out).toContain('- mycli：')
  })
}

// ───────────────────────── 13：第 1 輪回「錯誤：」 ─────────────────────────

test('T8-13：SPEC_TAIL 寫明第 1 輪回「錯誤：」時停止、回報原文、不呼叫 record_cold_read 與 confirm_plan', () => {
  const line = SPEC_TAIL.split('\n').find(l => l.includes('第 1 輪') && l.includes('以「錯誤：」開頭'))
  expect(line).toBeDefined()
  expect(line).toContain('停止')
  expect(line).toContain('原文')
  expect(line).toContain('不呼叫 record_cold_read')
  expect(line).toContain('confirm_plan')
})
