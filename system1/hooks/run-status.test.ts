// run_reviewer 的可用狀態：執行前擋下、失敗時列出各審查者的 sub／api 狀態、失敗不自動換家或換計費。
import { test, expect } from 'claude-code/testing'

import { AGY_FILE, MYCLI, SPEC_ID, run, rowOf, setup, type Kit, type World } from './testkit'

const AGY_GEMINI = { modelProvider: 'gemini' }
const cli = (c: Record<string, unknown>) => ({ custom: { mycli: { prompt: 'stdin', api_key_env: 'MY_KEY', ...c } }, reviewer: 'mycli' })
const BUILTIN = ['codex', 'grok', 'gemini']
const COLD = { kind: 'cold_read', spec_id: SPEC_ID, item_count: 1 }
const failed = (r: string) => expect(r.startsWith('審查失敗：')).toBe(true)
/** 失敗回傳列出這些審查者，且內建三家每行都有 sub 與 api 兩種狀態 */
const lists = (r: string, names: string[]) => {
  failed(r)
  for (const n of names) {
    const row = rowOf(r, n)
    expect(row).toBeTruthy()
    expect(row).toMatch(/sub (可用|不可用)/)
    expect(row).toMatch(/api (可用|不可用)/)
  }
}
const noRun = (k: Kit) => expect(k.spawns).toHaveLength(0)

// ───────────────────────── R27：agy 的 modelProvider ─────────────────────────

const gemSub: World = { g: { reviewer: 'gemini' }, agy: AGY_GEMINI }
test('R27：agy settings.json 的 modelProvider 為 gemini、gemini＋sub → CLI 0 次', async ($, on) => {
  const k = await setup($, on, gemSub)
  const r = await run($)
  noRun(k)
  failed(r)
  expect(r).toContain('modelProvider')
})
test('R27b：modelProvider 為 gemini、GEMINI_API_KEY 有值、gemini＋api → 執行 agy', async ($, on) => {
  const k = await setup($, on, { g: { reviewer: 'gemini', billing: 'api' }, agy: AGY_GEMINI, env: { GEMINI_API_KEY: 'k' } })
  await run($)
  expect(k.spawns).toHaveLength(1)
  expect(k.spawns[0].argv[0]).toBe('agy')
})
test('R27c：modelProvider 為 gemini、gemini＋sub → 失敗回傳列 gemini 的 sub 不可用', async ($, on) => {
  await setup($, on, gemSub)
  expect(rowOf(await run($), 'gemini')).toContain('sub 不可用')
})
test('R27g：modelProvider 為 gemini、GEMINI_API_KEY 有值、gemini＋sub → 失敗回傳列 gemini 的 api 可用', async ($, on) => {
  await setup($, on, { ...gemSub, env: { GEMINI_API_KEY: 'k' } })
  const row = rowOf(await run($), 'gemini')
  expect(row).toContain('sub 不可用')
  expect(row).toContain('api 可用')
})
test('R27h：agy settings.json 不存在、agy models 退出碼 0、gemini＋sub → 執行 agy', async ($, on) => {
  const k = await setup($, on, { g: { reviewer: 'gemini' } })
  expect(k.files.has(AGY_FILE)).toBe(false)
  await run($)
  expect(k.spawns).toHaveLength(1)
  expect(k.spawns[0].argv).toContain('agy')
})

// ───────────────────────── R28、R59：執行前的可用狀態 ─────────────────────────

type Gate = { id: string; name: string; w: World; run: boolean; has?: string[] }
const KEYS = { CODEX: 'CODEX_API_KEY', XAI: 'XAI_API_KEY', GEM: 'GEMINI_API_KEY' }
const gates: Gate[] = [
  { id: 'R28', name: 'codex＋sub、找不到 codex 執行檔 → 回報未安裝', w: { missing: ['codex'] }, run: false, has: ['未安裝'] },
  { id: 'R28b', name: "codex＋sub、codex login status 輸出不含 'ChatGPT' → 執行 0 次", w: { codexIn: false }, run: false, has: ['未登入'] },
  { id: 'R28c', name: "grok＋sub、grok models 輸出不含 'logged in with' → 執行 0 次", w: { g: { reviewer: 'grok' }, grokIn: false }, run: false, has: ['未登入'] },
  { id: 'R28d', name: 'gemini＋sub、agy models 退出碼為 1 → 執行 0 次', w: { g: { reviewer: 'gemini' }, agyIn: false }, run: false, has: ['未登入'] },
  { id: 'R28e', name: "codex＋api、CODEX_API_KEY 為空字串 → 執行 0 次", w: { g: { billing: 'api' }, env: { CODEX_API_KEY: '' } }, run: false, has: [KEYS.CODEX] },
  { id: 'R28f', name: "grok＋api、XAI_API_KEY 為空字串 → 執行 0 次", w: { g: { reviewer: 'grok', billing: 'api' }, env: { XAI_API_KEY: '' } }, run: false, has: [KEYS.XAI] },
  { id: 'R28g', name: "gemini＋api、GEMINI_API_KEY 為空字串 → 執行 0 次", w: { g: { reviewer: 'gemini', billing: 'api' }, env: { GEMINI_API_KEY: '' } }, run: false, has: [KEYS.GEM] },
  { id: 'R28h', name: "custom.mycli＋api、api_key_env 為 MY_KEY、MY_KEY 未設 → 執行 0 次", w: { g: { ...cli({ api: ['x', 'a'] }), billing: 'api' } }, run: false, has: ['MY_KEY'] },
  { id: 'R28i', name: 'custom.mycli 的 sub argv[0] 不存在、sub → 執行 0 次', w: { g: cli({ sub: ['x'] }), missing: ['x'] }, run: false, has: ['未安裝'] },
  { id: 'R28n', name: "codex＋api、CODEX_API_KEY 有值、codex login status 不含 ChatGPT → 執行 codex exec", w: { g: { billing: 'api' }, env: { CODEX_API_KEY: 'k' }, codexIn: false }, run: true, has: ['codex', 'exec'] },
  { id: 'R28o', name: "grok＋api、XAI_API_KEY 有值、grok models 不含 'logged in with' → 執行 grok 審查", w: { g: { reviewer: 'grok', billing: 'api' }, env: { XAI_API_KEY: 'k' }, grokIn: false }, run: true, has: ['grok'] },
  { id: 'R28p', name: 'gemini＋api、GEMINI_API_KEY 有值、agy models 退出碼 1 → 執行 agy 審查', w: { g: { reviewer: 'gemini', billing: 'api' }, env: { GEMINI_API_KEY: 'k' }, agyIn: false }, run: true, has: ['agy'] },
  { id: 'R28q', name: 'grok＋sub、找不到 grok 執行檔 → 回報未安裝', w: { g: { reviewer: 'grok' }, missing: ['grok'] }, run: false, has: ['未安裝'] },
  { id: 'R28r', name: 'gemini＋sub、找不到 agy 執行檔 → 回報未安裝', w: { g: { reviewer: 'gemini' }, missing: ['agy'] }, run: false, has: ['未安裝'] },
  { id: 'R28s', name: 'custom.mycli 的 sub argv[0] 不存在、sub → 回報未安裝', w: { g: cli({ sub: ['x'] }), missing: ['x'] }, run: false, has: ['未安裝'] },
  { id: 'R28t', name: "codex＋sub、codex login status 輸出不含 'ChatGPT' → 回報失敗", w: { codexIn: false }, run: false, has: ['未登入'] },
  { id: 'R28u', name: "grok＋sub、grok models 輸出不含 'logged in with' → 回報失敗", w: { g: { reviewer: 'grok' }, grokIn: false }, run: false, has: ['未登入'] },
  { id: 'R28v', name: 'gemini＋sub、agy models 退出碼為 1 → 回報失敗', w: { g: { reviewer: 'gemini' }, agyIn: false }, run: false, has: ['未登入'] },
  { id: 'R28w', name: "codex＋api、CODEX_API_KEY 為空字串 → 回報失敗，文字含 'CODEX_API_KEY'", w: { g: { billing: 'api' }, env: { CODEX_API_KEY: '' } }, run: false, has: ['CODEX_API_KEY'] },
  { id: 'R28x', name: "grok＋api、XAI_API_KEY 為空字串 → 回報失敗，文字含 'XAI_API_KEY'", w: { g: { reviewer: 'grok', billing: 'api' }, env: { XAI_API_KEY: '' } }, run: false, has: ['XAI_API_KEY'] },
  { id: 'R28y', name: "gemini＋api、GEMINI_API_KEY 為空字串 → 回報失敗，文字含 'GEMINI_API_KEY'", w: { g: { reviewer: 'gemini', billing: 'api' }, env: { GEMINI_API_KEY: '' } }, run: false, has: ['GEMINI_API_KEY'] },
  { id: 'R28z', name: "custom.mycli＋api、api_key_env 為 MY_KEY、MY_KEY 未設 → 回報失敗，文字含 'MY_KEY'", w: { g: { ...cli({ api: ['x', 'a'] }), billing: 'api' } }, run: false, has: ['MY_KEY'] },
  { id: 'R59d', name: 'codex＋api、CODEX_API_KEY 有值、找不到 codex → CLI 0 次', w: { g: { billing: 'api' }, env: { CODEX_API_KEY: 'k' }, missing: ['codex'] }, run: false, has: ['未安裝'] },
  { id: 'R59e', name: 'grok＋api、XAI_API_KEY 有值、找不到 grok → CLI 0 次', w: { g: { reviewer: 'grok', billing: 'api' }, env: { XAI_API_KEY: 'k' }, missing: ['grok'] }, run: false, has: ['未安裝'] },
  { id: 'R59f', name: 'gemini＋api、GEMINI_API_KEY 有值、找不到 agy → CLI 0 次', w: { g: { reviewer: 'gemini', billing: 'api' }, env: { GEMINI_API_KEY: 'k' }, missing: ['agy'] }, run: false, has: ['未安裝'] },
  { id: 'R59g', name: 'mycli＋api、MY_KEY 有值、api argv[0] 不存在 → CLI 0 次', w: { g: { ...cli({ api: ['x', 'a'] }), billing: 'api' }, env: { MY_KEY: 'k' }, missing: ['x'] }, run: false, has: ['未安裝'] },
  { id: 'R59h', name: 'codex＋api、CODEX_API_KEY 有值、找不到 codex → 回報未安裝', w: { g: { billing: 'api' }, env: { CODEX_API_KEY: 'k' }, missing: ['codex'] }, run: false, has: ['未安裝'] },
  { id: 'R59i', name: 'grok＋api、XAI_API_KEY 有值、找不到 grok → 回報未安裝', w: { g: { reviewer: 'grok', billing: 'api' }, env: { XAI_API_KEY: 'k' }, missing: ['grok'] }, run: false, has: ['未安裝'] },
  { id: 'R59j', name: 'gemini＋api、GEMINI_API_KEY 有值、找不到 agy → 回報未安裝', w: { g: { reviewer: 'gemini', billing: 'api' }, env: { GEMINI_API_KEY: 'k' }, missing: ['agy'] }, run: false, has: ['未安裝'] },
  { id: 'R59k', name: 'mycli＋api、MY_KEY 有值、api argv[0] 不存在 → 回報未安裝', w: { g: { ...cli({ api: ['x', 'a'] }), billing: 'api' }, env: { MY_KEY: 'k' }, missing: ['x'] }, run: false, has: ['未安裝'] },
]
for (const c of gates) {
  test(`${c.id}：${c.name}`, async ($, on) => {
    const k = await setup($, on, c.w)
    const r = await run($)
    if (c.run) {
      expect(k.spawns).toHaveLength(1)
      expect(r.startsWith('審查者：')).toBe(true)
      for (const h of c.has ?? []) expect(k.spawns[0].argv).toContain(h)
    } else {
      noRun(k)
      failed(r)
      for (const h of c.has ?? []) expect(r).toContain(h)
    }
  })
}

// ───────────────────────── R28、R55：失敗回傳的狀態表 ─────────────────────────

test('R28j：codex 未安裝時呼叫 run_reviewer → 失敗回傳列出 codex、grok、gemini 的可用狀態', async ($, on) => {
  await setup($, on, { missing: ['codex'] })
  lists(await run($), BUILTIN)
})
test('R28k：全域檔有 custom.mycli、codex 未安裝 → 失敗回傳列出 mycli 的可用狀態', async ($, on) => {
  await setup($, on, { g: { custom: MYCLI }, missing: ['codex'] })
  lists(await run($), [...BUILTIN, 'mycli'])
})
test('R28l：codex 審查退出碼 1 → 失敗回傳列出 codex、grok、gemini 的可用狀態', async ($, on) => {
  await setup($, on, { reply: { code: 1 } })
  const r = await run($)
  expect(r).toContain('退出碼 1')
  lists(r, BUILTIN)
})
test('R28m：codex 未安裝、grok 已登入、無 XAI_API_KEY → 失敗回傳列 grok 的 sub 可用、api 不可用', async ($, on) => {
  await setup($, on, { missing: ['codex'] })
  const row = rowOf(await run($), 'grok')
  expect(row).toContain('sub 可用')
  expect(row).toContain('api 不可用（缺 XAI_API_KEY）')
})

const tableCases: { id: string; name: string; w: World; input?: Record<string, unknown>; names: string[]; has?: string; hang?: boolean }[] = [
  { id: 'R55', name: 'codex＋sub 未登入', w: { codexIn: false }, names: BUILTIN },
  { id: 'R55b', name: 'grok＋sub 未登入', w: { g: { reviewer: 'grok' }, grokIn: false }, names: BUILTIN },
  { id: 'R55c', name: 'gemini＋sub、agy models 退出碼 1', w: { g: { reviewer: 'gemini' }, agyIn: false }, names: BUILTIN },
  { id: 'R55d', name: 'codex＋api、CODEX_API_KEY 未設', w: { g: { billing: 'api' } }, names: BUILTIN },
  { id: 'R55e', name: 'grok＋api、XAI_API_KEY 未設', w: { g: { reviewer: 'grok', billing: 'api' } }, names: BUILTIN },
  { id: 'R55f', name: 'gemini＋api、GEMINI_API_KEY 未設', w: { g: { reviewer: 'gemini', billing: 'api' } }, names: BUILTIN },
  { id: 'R55g', name: 'mycli＋api、MY_KEY 未設', w: { g: { ...cli({ api: ['x', 'a'] }), billing: 'api' } }, names: [...BUILTIN, 'mycli'] },
  { id: 'R55h', name: '全域檔有 custom.mycli、codex＋sub 未登入', w: { g: { custom: MYCLI }, codexIn: false }, names: [...BUILTIN, 'mycli'] },
  { id: 'R55i', name: '全域檔有 custom.mycli、codex＋api、CODEX_API_KEY 未設', w: { g: { custom: MYCLI, billing: 'api' } }, names: [...BUILTIN, 'mycli'] },
  { id: 'R55j', name: 'cold_read 缺結論行', w: { reply: { out: '只有意見' } }, input: COLD, names: BUILTIN, has: '結論' },
  { id: 'R55k', name: 'grok 審查執行滿 30 分鐘未結束', w: { g: { reviewer: 'grok' }, reply: { hang: true } }, names: BUILTIN, has: '逾時 30 分鐘', hang: true },
  { id: 'R55l', name: '全域檔有 custom.mycli、cold_read 缺結論行', w: { g: { custom: MYCLI }, reply: { out: '只有意見' } }, input: COLD, names: [...BUILTIN, 'mycli'], has: '結論' },
  { id: 'R55m', name: '全域檔有 custom.mycli、codex 審查退出碼 1', w: { g: { custom: MYCLI }, reply: { code: 1 } }, names: [...BUILTIN, 'mycli'], has: '退出碼 1' },
]
for (const c of tableCases) {
  const what = c.names.includes('mycli') && c.id !== 'R55g' ? '列出 mycli 的可用狀態' : '列出 codex、grok、gemini 的 sub 與 api 可用狀態'
  test(`${c.id}：${c.name} → 失敗回傳${what}`, async ($, on) => {
    const k = await setup($, on, c.w)
    const p = run($, c.input)
    if (c.hang) {
      for (let i = 0; i < 300 && k.spawns.length === 0; i++) await new Promise(r => setTimeout(r, 10))
      expect(k.spawns).toHaveLength(1)
      await k.clock.advance(30 * 60e3)
    }
    const r = await p
    lists(r, c.names)
    if (c.has) expect(r).toContain(c.has)
  })
}
test('R59l：codex 退出碼 1、grok 未安裝、XAI_API_KEY 有值 → 失敗回傳列 grok 的 api 不可用', async ($, on) => {
  await setup($, on, { reply: { code: 1 }, missing: ['grok'], env: { XAI_API_KEY: 'k' } })
  const r = await run($)
  expect(r).toContain('退出碼 1')
  expect(rowOf(r, 'grok')).toContain('api 不可用')
})

// ───────────────────────── R35：失敗不自動換家、換計費 ─────────────────────────

const exec = (k: Kit) => k.spawns.map(s => s.argv)
test('R35：全域檔 codex＋sub、codex 執行失敗 → grok、agy 審查執行 0 次', async ($, on) => {
  const k = await setup($, on, { g: { reviewer: 'codex', billing: 'sub' }, reply: { code: 1 } })
  failed(await run($))
  expect(exec(k)).toHaveLength(1)
  expect(exec(k)[0]).toContain('codex')
  expect(exec(k).flat()).not.toContain('grok')
  expect(exec(k).flat()).not.toContain('agy')
})
test('R35b：codex＋sub 執行失敗、CODEX_API_KEY 有值 → codex exec 執行次數為 1', async ($, on) => {
  const k = await setup($, on, { env: { CODEX_API_KEY: 'k' }, reply: { code: 1 } })
  failed(await run($))
  expect(exec(k)).toHaveLength(1)
  expect(exec(k)[0].slice(0, 3)).toEqual(['env', '-u', 'CODEX_API_KEY']) // 仍是 sub，沒有改走 api
})
test('R35c：grok＋sub 執行失敗、XAI_API_KEY 有值 → grok 審查執行次數為 1', async ($, on) => {
  const k = await setup($, on, { g: { reviewer: 'grok' }, env: { XAI_API_KEY: 'k' }, reply: { code: 1 } })
  failed(await run($))
  expect(exec(k)).toHaveLength(1)
  expect(k.spawns[0].env?.GROK_AUTH_PATH).toBeUndefined()
})
test('R35d：gemini＋sub 執行失敗、GEMINI_API_KEY 有值 → agy 審查執行次數為 1', async ($, on) => {
  const k = await setup($, on, { g: { reviewer: 'gemini' }, env: { GEMINI_API_KEY: 'k' }, reply: { code: 1 } })
  failed(await run($))
  expect(exec(k)).toHaveLength(1)
  expect(exec(k)[0]).not.toContain('--settings')
})
test('R35e：grok＋sub 未登入、XAI_API_KEY 有值 → codex、grok、agy 審查執行 0 次', async ($, on) => {
  const k = await setup($, on, { g: { reviewer: 'grok' }, grokIn: false, env: { XAI_API_KEY: 'k' } })
  const r = await run($)
  noRun(k)
  expect(r).toContain('未登入')
})
test('R35f：codex＋api、CODEX_API_KEY 未設、已登入 ChatGPT → codex exec 執行 0 次', async ($, on) => {
  const k = await setup($, on, { g: { billing: 'api' } })
  const r = await run($)
  noRun(k)
  expect(r).toContain('CODEX_API_KEY')
})
test('R35g：custom.mycli＋sub 執行失敗、MY_KEY 有值、有 api → mycli 審查執行次數為 1', async ($, on) => {
  const k = await setup($, on, { g: cli({ sub: ['x', 's'], api: ['x', 'a'] }), env: { MY_KEY: 'k' }, reply: { code: 1 } })
  failed(await run($))
  expect(exec(k)).toHaveLength(1)
  expect(exec(k)[0].slice(-2)).toEqual(['x', 's'])
})

// ───────────────────────── T9：內建審查者登入探測，未登入重試一次（審查執行本身不重試） ─────────────────────────

const probes = (k: Kit, exe: string) => k.runs.filter(a => a.includes(exe) && !a.includes('which'))
const PROBE = [
  ['codex', 'codex', 'Logged in using ChatGPT', 'Not logged in'],
  ['grok', 'grok', 'logged in with x', 'none'],
  ['gemini', 'agy', '', ''],
] as const
const seq = (exe: string, good: string, bad: string, okAt: number | null): World['run'] => {
  let n = 0
  return argv => {
    if (!argv.includes(exe) || argv[0] === 'which') return undefined
    n++
    const pass = okAt !== null && n >= okAt
    if (exe === 'agy') return { exitCode: pass ? 0 : 1 }
    return pass ? { stdout: good } : { exitCode: 1, stdout: bad }
  }
}
for (const [name, exe, good, bad] of PROBE) {
  test(`T9：${name} 第 1 次探測未登入、第 2 次已登入 → 等 1500ms、可用、審查執行`, async ($, on) => {
    const k = await setup($, on, { g: { reviewer: name }, run: seq(exe, good, bad, 2) })
    const r = await run($)
    expect(k.sleeps).toEqual([1500])
    expect(probes(k, exe)).toHaveLength(2)
    expect(probes(k, exe)[1]).toEqual(probes(k, exe)[0])
    expect(k.spawns).toHaveLength(1)
    expect(r.startsWith('審查者：')).toBe(true)
  })
  test(`T9：${name} 兩次探測都未登入 → 不可用、每次狀態恰探測 2 次、CLI 0 次`, async ($, on) => {
    const k = await setup($, on, { g: { reviewer: name }, run: seq(exe, good, bad, null) })
    const r = await run($)
    // 執行前檢查與失敗狀態表各算一次狀態，每次 2 探測、等 1 次
    expect(probes(k, exe)).toHaveLength(4)
    expect(k.sleeps).toEqual([1500, 1500])
    noRun(k)
    expect(rowOf(r, name)).toContain('sub 不可用')
  })
  test(`T9：${name} 第 1 次探測已登入 → 恰探測 1 次、不等待`, async ($, on) => {
    const k = await setup($, on, { g: { reviewer: name }, run: seq(exe, good, bad, 1) })
    await run($)
    expect(probes(k, exe)).toHaveLength(1)
    expect(k.sleeps).toEqual([])
  })
}
test('T9：探測丟例外（逾時）→ 不重試、每次狀態只探測 1 次、不等待', async ($, on) => {
  const k = await setup($, on, {
    g: { reviewer: 'grok' },
    run: argv => {
      if (argv.includes('grok') && argv[0] !== 'which') throw new Error('timeout')
      return undefined
    },
  })
  const r = await run($)
  // 執行前檢查與失敗狀態表各探測 1 次，兩次都不重試
  expect(probes(k, 'grok')).toHaveLength(2)
  expect(k.sleeps).toEqual([])
  expect(rowOf(r, 'grok')).toContain('sub 不可用')
})
