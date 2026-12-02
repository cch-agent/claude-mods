// 固定審查者：第 1 輪成功才寫 checks.reviewer（步驟 10）；第 2 輪起照抄（步驟 2、4）；其他 kind 不受固定綁住。
import { test, expect } from 'claude-code/testing'

import { COLD, TS_KEY, adjacent, jev, run, setup, specOf, specWrites, stripEnv, type Kit, type Reply, type World } from './testkit'

const KEYS = { CODEX_API_KEY: 'ck', XAI_API_KEY: 'xk', GEMINI_API_KEY: 'gk' }
const GROK_SUB = { reviewer: 'grok', billing: 'sub' }
const CODEX_PIN = { reviewer: 'codex', billing: 'sub' }
const failure = (r: string) => expect(r.startsWith('審查失敗：')).toBe(true)
const pinOf = (k: Kit) => specOf(k).checks.reviewer
const exe = (k: Kit, i = 0) => stripEnv(k.spawns[i].argv)[0]
const only = (k: Kit) => {
  expect(k.spawns).toHaveLength(1)
  return k.spawns[0].argv
}
const wait = async (k: Kit) => {
  for (let i = 0; i < 300 && k.spawns.length === 0; i++) await new Promise(r => setTimeout(r, 10))
  expect(k.spawns).toHaveLength(1)
}
const w = (o: World = {}): World => ({ env: KEYS, status: 'draft', ...o })

// ───────────────────────── R36：首次成功才固定 ─────────────────────────

test("R36：首次 cold_read 以 grok＋sub＋'m1' 成功 → checks.reviewer 存 grok、sub、m1", async ($, on) => {
  const k = await setup($, on, w({ g: { ...GROK_SUB, model: 'm1' } }))
  await run($, COLD)
  expect(pinOf(k)).toEqual({ reviewer: 'grok', billing: 'sub', model: 'm1' })
})
test('R36b：cold_read 首次成功、codex 檔位選深 → 規格檔 checks.reviewer 的 effort 為 high', async ($, on) => {
  const k = await setup($, on, w({ env: { ...KEYS, ...TS_KEY }, ...jev(0.9) }))
  await run($, COLD)
  expect(pinOf(k).effort).toBe('high')
})
test('R36d：cold_read 成功 → 規格檔 status 仍為 draft', async ($, on) => {
  const k = await setup($, on, w())
  await run($, COLD)
  expect(pinOf(k)).toBeDefined()
  expect(specOf(k).status).toBe('draft')
})
test('R36f：cold_read 首次成功、codex 檔位選深 → checks.reviewer 的 model 為 gpt-6.2-astra', async ($, on) => {
  const k = await setup($, on, w({ env: { ...KEYS, ...TS_KEY }, ...jev(0.9) }))
  await run($, COLD)
  expect(pinOf(k).model).toBe('gpt-6.2-astra')
})
test('R36g：cold_read 首次成功、codex、無 model、Jev 回 HTTP 500 → checks.reviewer 沒有 model、effort', async ($, on) => {
  const k = await setup($, on, w({ env: { ...KEYS, ...TS_KEY }, fetch: () => ({ status: 500, text: '' }) }))
  await run($, COLD)
  expect(k.fetches).toHaveLength(1)
  expect(pinOf(k)).toEqual({ reviewer: 'codex', billing: 'sub' })
})

// 首次執行沒有成功 → 規格檔沒有 checks.reviewer
type Fail = [id: string, name: string, w: World, input?: Record<string, unknown>]
const FAILS: Fail[] = [
  ['R36c', '首次 cold_read 執行失敗', { reply: { code: 1 } }],
  ['R36h', '首次 cold_read、專案檔 api、使用者拒絕', { p: { billing: 'api' }, answer: '不同意' }],
  ['R36i', '首次 cold_read、專案檔 api、`$.ui.ask` reject', { p: { billing: 'api' }, answer: 'reject' }],
  ['R36j', "首次 cold_read 退出碼 0、輸出 'B' 而無結論行", { reply: { out: 'B' } }],
  ['R36k', '首次 cold_read 退出碼 1', { reply: { code: 1 } }],
  ['R36l', '首次 cold_read、codex 未安裝', { missing: ['codex'] }],
  ['R36n', '首次 cold_read 退出碼 0、輸出空白', { reply: { out: '  \n' } }],
  ['R36o', '首次 cold_read、codex 未登入', { codexIn: false }],
  ['R36p', '首次 cold_read、codex＋api、CODEX_API_KEY 未設', { g: { billing: 'api' }, env: {} }],
  ['R36t', '首次 cold_read 帶 grok＋sub 改選、退出碼 1', { reply: { code: 1 } }, { reviewer: 'grok', billing: 'sub' }],
]
for (const [id, name, world, extra] of FAILS) {
  test(`${id}：${name} → 規格檔沒有 checks.reviewer`, async ($, on) => {
    const k = await setup($, on, w(world))
    const r = await run($, { ...COLD, ...extra })
    failure(r)
    expect(pinOf(k)).toBeUndefined()
    expect(specWrites(k)).toBe(0)
  })
}
test('R36m：首次 cold_read、grok 執行滿 30 分鐘未結束 → 規格檔沒有 checks.reviewer', async ($, on) => {
  const k = await setup($, on, w({ g: GROK_SUB, reply: { hang: true } }))
  const p = run($, COLD)
  await wait(k)
  await k.clock.advance(30 * 60e3)
  failure(await p)
  expect(pinOf(k)).toBeUndefined()
})
test('R36q：首次 cold_read 缺結論行失敗，第 2 次呼叫帶 grok＋sub → 執行 grok', async ($, on) => {
  const k = await setup($, on, w({ reply: s => (s.argv.includes('codex') ? { out: 'B' } : {}) }))
  failure(await run($, COLD))
  expect(exe(k, 0)).toBe('codex')
  const r = await run($, { ...COLD, reviewer: 'grok', billing: 'sub' })
  expect(r.startsWith('審查者：grok')).toBe(true)
  expect(k.spawns).toHaveLength(2)
  expect(exe(k, 1)).toBe('grok')
})
test('R36r：首次 cold_read、專案檔 api、使用者拒絕，再次呼叫 cold_read → 再詢問 1 次', async ($, on) => {
  const k = await setup($, on, w({ p: { billing: 'api' }, answer: '不同意' }))
  await run($, COLD)
  expect(k.asked).toHaveLength(1)
  await run($, COLD)
  expect(k.asked).toHaveLength(2)
})
test('R36s：首次 cold_read、codex、-o 末行「結論：同意」、stdout 空 → checks.reviewer 存 codex', async ($, on) => {
  const k = await setup($, on, w({ reply: { out: '意見\n結論：同意', stdout: '' } }))
  const r = await run($, COLD)
  expect(r.startsWith('審查者：codex')).toBe(true)
  expect(pinOf(k).reviewer).toBe('codex')
})
test('R36u：首次 cold_read 以 codex＋api 成功 → checks.reviewer 存 codex、api', async ($, on) => {
  const k = await setup($, on, w({ g: { billing: 'api' } }))
  await run($, COLD)
  expect(pinOf(k)).toMatchObject({ reviewer: 'codex', billing: 'api' })
})
test('R36v：首次 cold_read 以 custom.mycli＋sub 成功 → checks.reviewer 存 mycli、sub', async ($, on) => {
  const custom = { mycli: { sub: ['mycli', '-p', '{prompt}'], prompt: 'arg' } }
  const k = await setup($, on, w({ g: { reviewer: 'mycli', billing: 'sub', custom } }))
  await run($, COLD)
  expect(only(k)[0]).toBe('mycli')
  expect(pinOf(k)).toMatchObject({ reviewer: 'mycli', billing: 'sub' })
})
test('R36w：kind 為 discussion 帶 draft 規格的 spec_id 成功 → 規格檔沒有 checks.reviewer', async ($, on) => {
  const k = await setup($, on, w())
  const r = await run($, { kind: 'discussion', spec_id: 'spec1' })
  expect(r.startsWith('審查者：')).toBe(true)
  expect(pinOf(k)).toBeUndefined()
  expect(specWrites(k)).toBe(0)
})

// ───────────────────────── R37：第 2 輪起照抄固定 ─────────────────────────

const GROK_PIN = { reviewer: 'grok', billing: 'sub' }
const P = (pin: unknown, o: World = {}): World => w({ pin, ...o })

test('R37：checks.reviewer 為 grok，全域檔改為 codex，再呼叫 cold_read → 執行 grok', async ($, on) => {
  const k = await setup($, on, P(GROK_PIN, { g: { reviewer: 'codex' } }))
  await run($, COLD)
  expect(only(k)).toBeDefined()
  expect(exe(k)).toBe('grok')
})
test('R37b：checks.reviewer 沒有 model、TYPESAFE_API_KEY 有值，呼叫 cold_read → fetch 0 次', async ($, on) => {
  const k = await setup($, on, P(CODEX_PIN, { env: { ...KEYS, ...TS_KEY }, ...jev(0.9) }))
  await run($, COLD)
  expect(k.spawns).toHaveLength(1)
  expect(k.fetches).toHaveLength(0)
})
test('R37c：checks.reviewer 的 effort 為 high，第 2 次 cold_read → 執行的 argv 帶 effort high', async ($, on) => {
  const k = await setup($, on, P({ ...CODEX_PIN, effort: 'high' }))
  await run($, COLD)
  expect(adjacent(only(k), '-c', 'model_reasoning_effort=high')).toBe(true)
})
test('R37d：checks.reviewer 為 grok、grok 未安裝，呼叫 cold_read → 其他審查者執行 0 次', async ($, on) => {
  const k = await setup($, on, P(GROK_PIN, { missing: ['grok'] }))
  failure(await run($, COLD))
  expect(k.spawns).toHaveLength(0)
})
test('R37e：checks.cold_read 已有一筆，第 2 次 cold_read 失敗 → checks.cold_read 不變', async ($, on) => {
  const cold_read = [{ round: 1, spec_round: 1, spec_revision: 1, at: 't', comments: [], unresolved: [] }]
  const k = await setup($, on, P(GROK_PIN, { checks: { cold_read }, reply: { code: 1 } }))
  failure(await run($, COLD))
  expect(specOf(k).checks.cold_read).toEqual(cold_read)
})
test("R37f：checks.reviewer 為 codex＋sub＋'m9'＋high，第 2 次 cold_read → argv 的 model 為 m9", async ($, on) => {
  const k = await setup($, on, P({ ...CODEX_PIN, model: 'm9', effort: 'high' }))
  await run($, COLD)
  expect(adjacent(only(k), '-m', 'm9')).toBe(true)
})
test('R37g：checks.reviewer 含 model、effort，TYPESAFE_API_KEY 有值，呼叫 cold_read → fetch 0 次', async ($, on) => {
  const k = await setup($, on, P({ ...CODEX_PIN, model: 'm9', effort: 'high' }, { env: { ...KEYS, ...TS_KEY }, ...jev(0.9) }))
  await run($, COLD)
  expect(k.spawns).toHaveLength(1)
  expect(k.fetches).toHaveLength(0)
})
test("R37h：checks.reviewer 為 codex、無 model 與 effort，第 2 次 cold_read → argv 不含 '-m'、'-c'", async ($, on) => {
  const k = await setup($, on, P(CODEX_PIN))
  await run($, COLD)
  const argv = only(k)
  expect(argv).not.toContain('-m')
  expect(argv).not.toContain('-c')
})
test("R37i：checks.reviewer 為 codex、無 model，全域檔 model 改為 'm1'，cold_read → argv 不含 'm1'", async ($, on) => {
  const k = await setup($, on, P(CODEX_PIN, { g: { model: 'm1' } }))
  await run($, COLD)
  expect(only(k)).not.toContain('m1')
})
test('R37j：checks.reviewer 為 codex＋sub，全域檔改為 api，cold_read → argv 含 -u CODEX_API_KEY', async ($, on) => {
  const k = await setup($, on, P(CODEX_PIN, { g: { billing: 'api' } }))
  await run($, COLD)
  expect(adjacent(only(k), '-u', 'CODEX_API_KEY')).toBe(true)
})
test('R37k：checks.reviewer 為 grok＋api、專案未核准，第 2 次 cold_read → `$.ui.ask` 呼叫 1 次（2026-12-02 起固定的 api 執行前問一次）', async ($, on) => {
  const k = await setup($, on, P({ reviewer: 'grok', billing: 'api' }, { p: { billing: 'api' } }))
  await run($, COLD)
  expect(k.asked).toHaveLength(1)
  expect(k.spawns).toHaveLength(1)
})
test('R37l：checks.reviewer 為 grok＋sub，第 2 次 cold_read 退出碼 1 → checks.reviewer 不變', async ($, on) => {
  const k = await setup($, on, P(GROK_PIN, { reply: { code: 1 } }))
  failure(await run($, COLD))
  expect(pinOf(k)).toEqual(GROK_PIN)
  expect(specWrites(k)).toBe(0)
})
test('R37m：checks.reviewer 為 grok＋sub、grok 未安裝，第 2 次 cold_read → checks.reviewer 不變', async ($, on) => {
  const k = await setup($, on, P(GROK_PIN, { missing: ['grok'] }))
  failure(await run($, COLD))
  expect(pinOf(k)).toEqual(GROK_PIN)
  expect(specWrites(k)).toBe(0)
})
test('R37n：checks.reviewer 為 grok＋api，第 2 次 cold_read → env 含 GROK_AUTH_PATH', async ($, on) => {
  const k = await setup($, on, P({ reviewer: 'grok', billing: 'api' }))
  await run($, COLD)
  only(k)
  expect(k.spawns[0].env?.GROK_AUTH_PATH).toBeTruthy()
})
test("R37o：checks.reviewer 為 codex＋api，全域檔改為 sub，第 2 次 cold_read → argv 不含 '-u'", async ($, on) => {
  const k = await setup($, on, P({ reviewer: 'codex', billing: 'api' }, { g: { billing: 'sub' } }))
  await run($, COLD)
  expect(only(k)).not.toContain('-u')
})
test("R37p：checks.reviewer 為 gemini＋api，第 2 次 cold_read → argv 含 '--settings'", async ($, on) => {
  const k = await setup($, on, P({ reviewer: 'gemini', billing: 'api' }))
  await run($, COLD)
  expect(only(k)).toContain('--settings')
})
test('R37q：checks.reviewer 為 grok、grok 未安裝，呼叫 cold_read → run_reviewer 回報未安裝', async ($, on) => {
  await setup($, on, P(GROK_PIN, { missing: ['grok'] }))
  const r = await run($, COLD)
  failure(r)
  expect(r).toContain('未安裝')
})
test('R37r：checks.reviewer 為 grok、cold_read 因 grok 未安裝失敗，恢復後再呼叫 → 執行 grok', async ($, on) => {
  const world = P(GROK_PIN, { missing: ['grok'] })
  const k = await setup($, on, world)
  failure(await run($, COLD))
  expect(k.spawns).toHaveLength(0)
  world.missing = []
  await run($, COLD)
  expect(only(k)).toBeDefined()
  expect(exe(k)).toBe('grok')
})
test('R37s：checks.reviewer 為 grok＋sub，第 2 次 cold_read 缺結論行 → checks.reviewer 不變', async ($, on) => {
  const k = await setup($, on, P(GROK_PIN, { reply: { stdout: 'B' } }))
  failure(await run($, COLD))
  expect(pinOf(k)).toEqual(GROK_PIN)
  expect(specWrites(k)).toBe(0)
})

// ───────────────────────── R38f、R41f：清除與紀錄 ─────────────────────────

test('R38f：checks.reviewer 為 grok、confirm_plan 答「修改」、全域檔為 codex，再 cold_read → 執行 codex', async ($, on) => {
  const k = await setup($, on, P(GROK_PIN, { g: { reviewer: 'codex' }, answer: '修改' }))
  await $.tool.call({ tool: 'mcp__system1__confirm_plan', spec_id: 'spec1' } as any)
  expect(pinOf(k)).toBeUndefined()
  await run($, COLD)
  expect(only(k)).toBeDefined()
  expect(exe(k)).toBe('codex')
})
test('R41f：規格 A 剛冷讀成功、B 沒有 checks.reviewer，對 B 呼叫 record_cold_read → 無 reviewer 鍵', async ($, on) => {
  const k = await setup($, on, w())
  await run($, COLD)
  expect(pinOf(k)).toBeDefined()
  const b = { ...specOf(k), id: 'spec2', checks: { round: 1, revision: 1, agent: 'x', layer2: {} } }
  k.files.set('/repo/context/specs/spec2.json', JSON.stringify(b))
  await $.tool.call({ tool: 'mcp__system1__record_cold_read', spec_id: 'spec2', round: 1, comments: [{ text: 'c', disposition: 'rebut', reason: 'r' }], unresolved: [] } as any)
  const entry = JSON.parse(k.files.get('/repo/context/specs/spec2.json')!).checks.cold_read.at(-1)
  expect(entry).toBeDefined()
  expect('reviewer' in entry).toBe(false)
  expect('billing' in entry).toBe(false)
  expect('model' in entry).toBe(false)
})

// ───────────────────────── R56：其他 kind 不受固定綁住、也不寫固定 ─────────────────────────

const OTHERS = [
  ['discussion', 'R56', 'R56c'],
  ['code_review', 'R56b', 'R56d'],
] as const
for (const [kind, idRun, idKeep] of OTHERS) {
  test(`${idRun}：規格 checks.reviewer 為 grok、全域檔 codex，${kind} 帶其 spec_id → 執行 codex`, async ($, on) => {
    const k = await setup($, on, P(GROK_PIN, { g: { reviewer: 'codex' } }))
    await run($, { kind, spec_id: 'spec1' })
    expect(only(k)).toBeDefined()
    expect(exe(k)).toBe('codex')
  })
  test(`${idKeep}：checks.reviewer 為 grok、全域檔 codex，${kind} 帶其 spec_id 成功 → checks.reviewer 不變`, async ($, on) => {
    const k = await setup($, on, P(GROK_PIN, { g: { reviewer: 'codex' } }))
    const r = await run($, { kind, spec_id: 'spec1' })
    expect(r.startsWith('審查者：codex')).toBe(true)
    expect(pinOf(k)).toEqual(GROK_PIN)
    expect(specWrites(k)).toBe(0)
  })
}
test('R56e：kind 為 code_review 帶 draft 規格的 spec_id 成功 → 規格檔沒有 checks.reviewer', async ($, on) => {
  const k = await setup($, on, w())
  const r = await run($, { kind: 'code_review', spec_id: 'spec1' })
  expect(r.startsWith('審查者：')).toBe(true)
  expect(pinOf(k)).toBeUndefined()
})
test("R56f：checks.reviewer 為 codex＋'m9'、全域檔 codex＋'m1'，discussion 帶 spec_id → argv 的 model 為 m1", async ($, on) => {
  const k = await setup($, on, P({ ...CODEX_PIN, model: 'm9' }, { g: { reviewer: 'codex', model: 'm1' } }))
  await run($, { kind: 'discussion', spec_id: 'spec1' })
  expect(adjacent(only(k), '-m', 'm1')).toBe(true)
})
test("R56g：checks.reviewer 為 codex＋api、全域檔 codex＋sub，discussion 帶 spec_id → argv 含 '-u'", async ($, on) => {
  const k = await setup($, on, P({ reviewer: 'codex', billing: 'api' }, { g: { reviewer: 'codex', billing: 'sub' } }))
  await run($, { kind: 'discussion', spec_id: 'spec1' })
  expect(only(k)).toContain('-u')
})
test("R56h：checks.reviewer 為 codex＋'m9'、全域檔無 model，discussion 帶 spec_id、Jev 0.9 → fetch 1 次", async ($, on) => {
  const k = await setup($, on, P({ ...CODEX_PIN, model: 'm9' }, { env: { ...KEYS, ...TS_KEY }, ...jev(0.9) }))
  await run($, { kind: 'discussion', spec_id: 'spec1' })
  expect(k.spawns).toHaveLength(1)
  expect(k.fetches).toHaveLength(1)
})

// ───────────────────────── R57：同意 api 後仍須成功才固定 ─────────────────────────

const GROK_API = { ...COLD, reviewer: 'grok', billing: 'api' }
const R57: [string, string, Reply, boolean?][] = [
  ['R57', '退出碼 1', { code: 1 }],
  ['R57b', '缺結論行', { stdout: 'B' }],
  ['R57c', '輸出空白', { stdout: '  \n' }],
]
for (const [id, name, reply] of R57) {
  test(`${id}：首次 cold_read 帶 grok＋api、答同意、${name} → 規格檔沒有 checks.reviewer`, async ($, on) => {
    const k = await setup($, on, w({ reply }))
    failure(await run($, GROK_API))
    expect(k.asked).toHaveLength(1)
    expect(k.spawns).toHaveLength(1)
    expect(pinOf(k)).toBeUndefined()
  })
}
test('R57d：首次 cold_read 帶 grok＋api、答同意、滿 30 分鐘未結束 → 規格檔沒有 checks.reviewer', async ($, on) => {
  const k = await setup($, on, w({ reply: { hang: true } }))
  const p = run($, GROK_API)
  await wait(k)
  await k.clock.advance(30 * 60e3)
  failure(await p)
  expect(k.asked).toHaveLength(1)
  expect(pinOf(k)).toBeUndefined()
})
test('R57e：首次 cold_read 帶 grok＋api、答同意後退出碼 1，再帶 grok＋api → 再詢問 1 次', async ($, on) => {
  const k = await setup($, on, w({ reply: { code: 1 } }))
  await run($, GROK_API)
  expect(k.asked).toHaveLength(1)
  await run($, GROK_API)
  expect(k.asked).toHaveLength(2)
})
test('R57f：首次 cold_read 帶 grok＋api、答同意後缺結論行，再帶 codex＋sub → 執行 codex', async ($, on) => {
  const k = await setup($, on, w({ reply: s => (s.argv.includes('grok') ? { stdout: 'B' } : {}) }))
  failure(await run($, GROK_API))
  await run($, { ...COLD, reviewer: 'codex', billing: 'sub' })
  expect(k.spawns).toHaveLength(2)
  expect(exe(k, 0)).toBe('grok')
  expect(exe(k, 1)).toBe('codex')
})
test('R57g：首次 cold_read 帶 grok＋sub 改選、缺結論行 → 規格檔沒有 checks.reviewer', async ($, on) => {
  const k = await setup($, on, w({ reply: { stdout: 'B' } }))
  failure(await run($, { ...COLD, reviewer: 'grok', billing: 'sub' }))
  expect(pinOf(k)).toBeUndefined()
})
