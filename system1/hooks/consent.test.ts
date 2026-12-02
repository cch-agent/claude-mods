// 設定來源的 api 計費：專案層生效而未核准 → 詢問、同意才寫入全域檔 approved_api_projects（步驟 6）。
import { test, expect } from 'claude-code/testing'

import { COLD, MYCLI, adjacent, configWrites, globalOf, run, setup, stripEnv, type Kit, type World } from './testkit'

const KEYS = { CODEX_API_KEY: 'ck', XAI_API_KEY: 'xk', GEMINI_API_KEY: 'gk', MY_KEY: 'mk' }
const CODEX_API = { billing: 'api' }
const GROK_API = { reviewer: 'grok', billing: 'api' }
const failure = (r: string) => expect(r.startsWith('審查失敗：')).toBe(true)
const exe = (k: Kit, i = 0) => stripEnv(k.spawns[i].argv)[0]
/** 恰好執行一次並回傳該次 argv（避免「argv 不含 X」在根本沒執行時空洞通過） */
const only = (k: Kit) => {
  expect(k.spawns).toHaveLength(1)
  return k.spawns[0].argv
}

type Row = [id: string, name: string, w: World, input: Record<string, unknown>, check: (k: Kit, r: string) => void]
function table(rows: Row[]) {
  for (const [id, name, w, input, check] of rows) {
    test(`${id}：${name}`, async ($, on) => {
      const k = await setup($, on, { env: KEYS, ...w })
      const r = await run($, input)
      check(k, r)
    })
  }
}

// ───────────────────────── R12c、R13：專案層 api 未核准 ─────────────────────────

table([
  ['R12c', '專案檔 billing 為 api、approved_api_projects 列入自己，全域檔未列 → 仍詢問使用者', { p: { ...CODEX_API, approved_api_projects: ['/repo'] } }, {}, k => expect(k.asked).toHaveLength(1)],
  ['R13', '專案檔 billing 為 api、使用者答同意 → 全域檔 approved_api_projects 含專案根目錄', { p: CODEX_API }, {}, k => expect(globalOf(k).approved_api_projects).toContain('/repo')],
  ['R13b', '專案檔 billing 為 api、使用者拒絕 → 審查者 CLI 執行 0 次', { p: CODEX_API, answer: '不同意' }, {}, k => expect(k.spawns).toHaveLength(0)],
  ['R13c', '專案檔 billing 為 api、專案根目錄已在全域檔 approved_api_projects → 詢問 0 次', { p: CODEX_API, g: { approved_api_projects: ['/repo'] } }, {}, k => {
    expect(k.asked).toHaveLength(0)
    expect(k.spawns).toHaveLength(1)
  }],
  ['R13d', '專案檔 billing 為 api、`$.ui.ask` reject（非互動）→ 審查者 CLI 執行 0 次', { p: CODEX_API, answer: 'reject' }, {}, k => {
    expect(k.asked).toHaveLength(1)
    expect(k.spawns).toHaveLength(0)
  }],
  ['R13e', "全域檔 codex＋api、專案檔只有 {reviewer:'grok'}、專案未核准 → 詢問 1 次", { g: { reviewer: 'codex', billing: 'api' }, p: { reviewer: 'grok' } }, {}, k => expect(k.asked).toHaveLength(1)],
  ['R13f', "全域檔 codex＋api、專案檔只有 {model:'m2'}、專案未核准 → 詢問 1 次", { g: { reviewer: 'codex', billing: 'api' }, p: { model: 'm2' } }, {}, k => expect(k.asked).toHaveLength(1)],
  ['R13g', "全域檔 codex＋api、專案檔只有 {billing:'sub'}、專案未核准 → 詢問 0 次", { g: { reviewer: 'codex', billing: 'api' }, p: { billing: 'sub' } }, {}, k => {
    expect(k.asked).toHaveLength(0)
    expect(k.spawns).toHaveLength(1)
  }],
  ['R13h', '全域檔 codex＋api、無專案檔、專案未核准 → 詢問 0 次', { g: { reviewer: 'codex', billing: 'api' } }, {}, k => {
    expect(k.asked).toHaveLength(0)
    expect(k.spawns).toHaveLength(1)
  }],
  ['R13i', '全域檔 codex＋api、專案檔只有 tiers 鍵、專案未核准 → 詢問 0 次', { g: { reviewer: 'codex', billing: 'api' }, p: { tiers: { codex: { deep: { model: 'x' } } } } }, {}, k => {
    expect(k.asked).toHaveLength(0)
    expect(k.spawns).toHaveLength(1)
  }],
  ['R13j', '專案檔 billing 為 api、使用者拒絕 → run_reviewer 回報失敗', { p: CODEX_API, answer: '不同意' }, {}, (_k, r) => failure(r)],
  ['R13k', '專案檔 billing 為 api、`$.ui.ask` reject → run_reviewer 回報失敗', { p: CODEX_API, answer: 'reject' }, {}, (_k, r) => failure(r)],
  ['R13l', '專案檔 grok＋api 未核准、有 XAI_API_KEY、使用者答同意 → 執行 grok，env 含 GROK_AUTH_PATH', { p: GROK_API }, {}, k => {
    only(k)
    expect(exe(k)).toBe('grok')
    expect(k.spawns[0].env?.GROK_AUTH_PATH).toBeTruthy()
  }],
  ['R13m', '專案檔 billing 為 api、使用者拒絕 → 全域檔 approved_api_projects 不變', { p: CODEX_API, answer: '不同意', g: { approved_api_projects: ['/p'] } }, {}, k => {
    expect(globalOf(k).approved_api_projects).toEqual(['/p'])
    expect(configWrites(k)).toBe(0)
  }],
  ['R13n', '專案檔 billing 為 api、`$.ui.ask` reject → 全域檔 approved_api_projects 不變', { p: CODEX_API, answer: 'reject', g: { approved_api_projects: ['/p'] } }, {}, k => {
    expect(globalOf(k).approved_api_projects).toEqual(['/p'])
    expect(configWrites(k)).toBe(0)
  }],
])

test('R13o：全域檔含 custom、tiers，專案檔 api，使用者答同意 → 全域檔 custom、tiers 不變', async ($, on) => {
  const g = { custom: MYCLI, tiers: { codex: { deep: { model: 'x' } } } }
  const k = await setup($, on, { env: KEYS, g, p: CODEX_API })
  await run($)
  expect(k.asked).toHaveLength(1)
  expect(globalOf(k).custom).toEqual(g.custom)
  expect(globalOf(k).tiers).toEqual(g.tiers)
})

test('R13p：專案檔 billing 為 api、使用者答同意，第 2 次呼叫 run_reviewer → 第 2 次詢問 0 次', async ($, on) => {
  const k = await setup($, on, { env: KEYS, p: CODEX_API })
  await run($)
  expect(k.asked).toHaveLength(1)
  await run($)
  expect(k.asked).toHaveLength(1)
  expect(k.spawns).toHaveLength(2)
})

// ───────────────────────── R51：寫入全域檔 ─────────────────────────

test("R51：approved_api_projects 為 ['/p']，專案檔 api、答同意 → 值為 ['/p', 專案根目錄]", async ($, on) => {
  const k = await setup($, on, { env: KEYS, g: { approved_api_projects: ['/p'] }, p: CODEX_API })
  await run($)
  expect(globalOf(k).approved_api_projects).toEqual(['/p', '/repo'])
})
test("R51b：全域檔 codex＋sub＋'m1'，專案檔 grok＋api、答同意 → 全域檔 reviewer、billing、model 不變", async ($, on) => {
  const k = await setup($, on, { env: KEYS, g: { reviewer: 'codex', billing: 'sub', model: 'm1' }, p: GROK_API })
  await run($)
  expect(k.asked).toHaveLength(1)
  const g = globalOf(k)
  expect([g.reviewer, g.billing, g.model]).toEqual(['codex', 'sub', 'm1'])
  expect(g.approved_api_projects).toEqual(['/repo'])
})
test("R51c：全域檔只有 custom 鍵，專案檔 grok＋api＋'m2'、答同意 → 全域檔無 reviewer、billing、model 鍵", async ($, on) => {
  const k = await setup($, on, { env: KEYS, g: { custom: MYCLI }, p: { ...GROK_API, model: 'm2' } })
  await run($)
  expect(k.asked).toHaveLength(1)
  const g = globalOf(k)
  expect(Object.keys(g).sort()).toEqual(['approved_api_projects', 'custom'])
})

// ───────────────────────── R52：專案檔只覆蓋部分鍵，仍以專案層生效的設定詢問後執行 ─────────────────────────

const G_CODEX_API = { reviewer: 'codex', billing: 'api' }
const myApi = (k: Kit) => expect(stripEnv(only(k)).slice(0, 2)).toEqual(['mycli', '--api'])
table([
  ['R52', "全域檔 codex＋api、專案檔僅 {reviewer:'grok'} 未核准、答同意 → 執行 grok", { g: G_CODEX_API, p: { reviewer: 'grok' } }, {}, k => {
    only(k)
    expect(exe(k)).toBe('grok')
    expect(k.asked).toHaveLength(1)
  }],
  ['R52b', "全域檔 codex＋api、專案檔僅 {reviewer:'grok'} 未核准、答同意 → env 含 GROK_AUTH_PATH", { g: G_CODEX_API, p: { reviewer: 'grok' } }, {}, k => {
    only(k)
    expect(k.spawns[0].env?.GROK_AUTH_PATH).toBeTruthy()
  }],
  ['R52c', "全域檔 codex＋api、專案檔僅 {reviewer:'grok'} 未核准、答同意 → argv 不含 '-u'", { g: G_CODEX_API, p: { reviewer: 'grok' } }, {}, k => expect(only(k)).not.toContain('-u')],
  ['R52d', "全域檔 codex＋api、專案檔僅 {model:'m2'} 未核准、答同意 → codex 的 argv 含 'm2'", { g: G_CODEX_API, p: { model: 'm2' } }, {}, k => {
    expect(adjacent(only(k), '-m', 'm2')).toBe(true)
    expect(exe(k)).toBe('codex')
  }],
  ['R52e', "全域檔 codex＋api、專案檔僅 {model:'m2'} 未核准、答同意 → codex 的 argv 不含 '-u'", { g: G_CODEX_API, p: { model: 'm2' } }, {}, k => {
    expect(exe(k)).toBe('codex')
    expect(only(k)).not.toContain('-u')
  }],
  ['R52f', "全域檔 codex＋api、專案檔僅 {reviewer:'gemini'} 未核准、答同意 → agy 的 argv 含 '--settings'", { g: G_CODEX_API, p: { reviewer: 'gemini' } }, {}, k => {
    expect(only(k)).toContain('--settings')
    expect(exe(k)).toBe('agy')
  }],
  ['R52g', "全域檔 codex＋api、專案檔僅 {reviewer:'gemini'} 未核准、答同意 → agy 的 argv 不含 '-u'", { g: G_CODEX_API, p: { reviewer: 'gemini' } }, {}, k => {
    expect(exe(k)).toBe('agy')
    expect(only(k)).not.toContain('-u')
  }],
  ['R52h', "全域檔 codex＋api、專案檔僅 {reviewer:'mycli'} 未核准、答同意 → 執行 custom.mycli.api", { g: { ...G_CODEX_API, custom: MYCLI }, p: { reviewer: 'mycli' } }, {}, myApi],
  ['R52i', "全域檔 codex＋api、專案檔僅 {reviewer:'mycli'} 未核准、答同意 → argv 不含 '-u'", { g: { ...G_CODEX_API, custom: MYCLI }, p: { reviewer: 'mycli' } }, {}, k => {
    myApi(k)
    expect(only(k)).not.toContain('-u')
  }],
  ['R52j', "全域檔 codex＋sub、專案檔僅 {billing:'api'} 未核准、答同意 → codex 的 argv 不含 '-u'", { g: { reviewer: 'codex', billing: 'sub' }, p: { billing: 'api' } }, {}, k => {
    expect(exe(k)).toBe('codex')
    expect(k.asked).toHaveLength(1)
    expect(only(k)).not.toContain('-u')
  }],
  ['R52k', "專案檔 grok＋api 未核准、有 XAI_API_KEY、答同意 → argv 不含 '-u'", { p: GROK_API }, {}, k => {
    expect(exe(k)).toBe('grok')
    expect(only(k)).not.toContain('-u')
  }],
])

// ───────────────────────── R53：三種 kind 都走同一個核准 ─────────────────────────

const DISC = { kind: 'discussion' }
const CODE = { kind: 'code_review' }
table([
  ['R53', 'kind 為 discussion、專案檔 api 未核准 → `$.ui.ask` 呼叫 1 次', { p: CODEX_API }, DISC, k => expect(k.asked).toHaveLength(1)],
  ['R53b', 'kind 為 code_review、專案檔 api 未核准 → `$.ui.ask` 呼叫 1 次', { p: CODEX_API }, CODE, k => expect(k.asked).toHaveLength(1)],
  ['R53c', '首次 cold_read、專案檔 api 未核准、未帶改選欄位 → `$.ui.ask` 呼叫 1 次', { p: CODEX_API }, COLD, k => expect(k.asked).toHaveLength(1)],
  ['R53d', 'kind 為 discussion、專案檔 api 未核准、使用者拒絕 → 審查者 CLI 執行 0 次', { p: CODEX_API, answer: '不同意' }, DISC, k => {
    expect(k.asked).toHaveLength(1)
    expect(k.spawns).toHaveLength(0)
  }],
  ['R53e', 'kind 為 code_review、專案檔 api 未核准、使用者拒絕 → 審查者 CLI 執行 0 次', { p: CODEX_API, answer: '不同意' }, CODE, k => {
    expect(k.asked).toHaveLength(1)
    expect(k.spawns).toHaveLength(0)
  }],
  ['R53f', '首次 cold_read、專案檔 api 未核准、使用者拒絕 → 審查者 CLI 執行 0 次', { p: CODEX_API, answer: '不同意' }, COLD, k => {
    expect(k.asked).toHaveLength(1)
    expect(k.spawns).toHaveLength(0)
  }],
  ['R53g', 'kind 為 discussion、專案檔 api 未核准、使用者拒絕 → run_reviewer 回報失敗', { p: CODEX_API, answer: '不同意' }, DISC, (_k, r) => failure(r)],
  ['R53h', 'kind 為 code_review、專案檔 api 未核准、使用者拒絕 → run_reviewer 回報失敗', { p: CODEX_API, answer: '不同意' }, CODE, (_k, r) => failure(r)],
  ['R53i', 'kind 為 discussion、專案檔 api 未核准、`$.ui.ask` reject → 審查者 CLI 執行 0 次', { p: CODEX_API, answer: 'reject' }, DISC, k => {
    expect(k.asked).toHaveLength(1)
    expect(k.spawns).toHaveLength(0)
  }],
  ['R53j', 'kind 為 code_review、專案檔 api 未核准、`$.ui.ask` reject → 審查者 CLI 執行 0 次', { p: CODEX_API, answer: 'reject' }, CODE, k => {
    expect(k.asked).toHaveLength(1)
    expect(k.spawns).toHaveLength(0)
  }],
  ['R53k', 'kind 為 discussion、專案檔 grok＋api 未核准、答同意 → env 含 GROK_AUTH_PATH', { p: GROK_API }, DISC, k => {
    only(k)
    expect(k.spawns[0].env?.GROK_AUTH_PATH).toBeTruthy()
  }],
  ['R53l', 'kind 為 code_review、專案檔 grok＋api 未核准、答同意 → env 含 GROK_AUTH_PATH', { p: GROK_API }, CODE, k => {
    only(k)
    expect(k.spawns[0].env?.GROK_AUTH_PATH).toBeTruthy()
  }],
])

// ───────────────────────── T9（2026-12-02 使用者決定）：固定的 api 審查者執行前問一次 ─────────────────────────

const PIN_API = { reviewer: 'codex', billing: 'api' }
const PIN_SUB = { reviewer: 'codex', billing: 'sub' }
const pinW = (o: World = {}): World => ({ env: KEYS, status: 'draft', pin: PIN_API, ...o })
const specPin = (k: Kit) => JSON.parse(k.files.get('/repo/context/specs/spec1.json')!).checks.reviewer

test('T9：固定 codex＋api、專案未核准、答同意 → 問 1 次、全域檔 approved_api_projects 含專案根目錄、執行 1 次', async ($, on) => {
  const k = await setup($, on, pinW())
  await run($, COLD)
  expect(k.asked).toHaveLength(1)
  expect(globalOf(k).approved_api_projects).toContain('/repo')
  expect(k.spawns).toHaveLength(1)
})
test('T9：問句說明此規格固定用 api 計費、可能產生費用、專案路徑、同意會記住', async ($, on) => {
  const k = await setup($, on, pinW())
  await run($, COLD)
  const q = k.asked[0]
  for (const s of ['固定', 'api', '費用', '/repo', '記住']) expect(q).toContain(s)
})
for (const answer of ['不同意', 'reject']) {
  test(`T9：固定 codex＋api、專案未核准、答「${answer}」→ 失敗、CLI 執行 0 次、checks.reviewer 不變、全域檔不寫`, async ($, on) => {
    const k = await setup($, on, pinW({ answer, g: { approved_api_projects: ['/p'] } }))
    failure(await run($, COLD))
    expect(k.asked).toHaveLength(1)
    expect(k.spawns).toHaveLength(0)
    expect(specPin(k)).toEqual(PIN_API)
    expect(globalOf(k).approved_api_projects).toEqual(['/p'])
    expect(configWrites(k)).toBe(0)
  })
}
test('T9：固定 codex＋api、專案未核准、同意但寫入全域檔失敗 → 失敗、CLI 執行 0 次、checks.reviewer 不變', async ($, on) => {
  const k = await setup($, on, pinW({ writeFail: p => (p.endsWith('/.claude/reviewer.json') ? 'EACCES' : undefined) }))
  failure(await run($, COLD))
  expect(k.spawns).toHaveLength(0)
  expect(specPin(k)).toEqual(PIN_API)
})
test('T9：固定 codex＋api、專案根目錄已在全域檔 approved_api_projects → 不問、執行 1 次', async ($, on) => {
  const k = await setup($, on, pinW({ g: { approved_api_projects: ['/repo'] } }))
  await run($, COLD)
  expect(k.asked).toHaveLength(0)
  expect(k.spawns).toHaveLength(1)
})
test('T9：固定 codex＋sub、專案未核准 → 不問、執行 1 次', async ($, on) => {
  const k = await setup($, on, pinW({ pin: PIN_SUB }))
  await run($, COLD)
  expect(k.asked).toHaveLength(0)
  expect(k.spawns).toHaveLength(1)
})
test('T9：固定 codex＋api、答同意後第 2 輪 → 第 2 輪不問、共執行 2 次', async ($, on) => {
  const k = await setup($, on, pinW())
  await run($, COLD)
  await run($, COLD)
  expect(k.asked).toHaveLength(1)
  expect(k.spawns).toHaveLength(2)
})
test('T9：固定 codex＋api、全域檔核准只列別的專案 → 仍問 1 次並追加專案根目錄', async ($, on) => {
  const k = await setup($, on, pinW({ g: { approved_api_projects: ['/other'] } }))
  await run($, COLD)
  expect(k.asked).toHaveLength(1)
  expect(globalOf(k).approved_api_projects).toEqual(['/other', '/repo'])
})
test('T9：改選 grok＋api、答同意 → 問 1 次、仍不寫全域檔核准', async ($, on) => {
  const k = await setup($, on, { env: KEYS, status: 'draft' })
  await run($, { ...COLD, reviewer: 'grok', billing: 'api' })
  expect(k.asked).toHaveLength(1)
  expect(configWrites(k)).toBe(0)
})
