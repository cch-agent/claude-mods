// 第 1 輪改選（reviewer＋billing）：步驟 2、4、6。改選不帶設定的 model；改選＋api 一律詢問一次、不寫核准。
import { test, expect } from 'claude-code/testing'

import { COLD, MYCLI, TS_KEY, adjacent, configWrites, globalOf, jev, run, setup, specOf, stripEnv, type Kit, type World } from './testkit'

const KEYS = { CODEX_API_KEY: 'ck', XAI_API_KEY: 'xk', GEMINI_API_KEY: 'gk', MY_KEY: 'mk' }
const PIN = { reviewer: 'codex', billing: 'sub' }
const GROK_SUB = { reviewer: 'grok', billing: 'sub' }
const GROK_API = { reviewer: 'grok', billing: 'api' }
const rs = (reviewer: string, billing: string) => ({ ...COLD, reviewer, billing })
const failure = (r: string) => expect(r.startsWith('審查失敗：')).toBe(true)
const err = (r: string) => expect(r.startsWith('錯誤：')).toBe(true)
const exe = (k: Kit, i = 0) => stripEnv(k.spawns[i].argv)[0]
const only = (k: Kit) => {
  expect(k.spawns).toHaveLength(1)
  return k.spawns[0].argv
}
const noRun = (k: Kit) => expect(k.spawns).toHaveLength(0)
const myApi = (k: Kit) => expect(stripEnv(only(k)).slice(0, 2)).toEqual(['mycli', '--api'])

type Row = [id: string, name: string, w: World, input: Record<string, unknown>, check: (k: Kit, r: string) => void]
function table(rows: Row[]) {
  for (const [id, name, w, input, check] of rows) {
    test(`${id}：${name}`, async ($, on) => {
      const k = await setup($, on, { env: KEYS, status: 'draft', ...w })
      const r = await run($, input)
      check(k, r)
    })
  }
}

// ───────────────────────── R39：改選的基本行為 ─────────────────────────

table([
  ['R39b', "全域檔 codex，首次 cold_read 帶 reviewer 'grok'、billing 'sub' → 執行 grok", { g: { reviewer: 'codex' } }, rs('grok', 'sub'), k => {
    only(k)
    expect(exe(k)).toBe('grok')
  }],
  ['R39c', "首次 cold_read 帶 reviewer 'grok'、billing 'sub' → `reviewer.json` 寫入 0 次", {}, rs('grok', 'sub'), k => {
    expect(k.spawns).toHaveLength(1)
    expect(configWrites(k)).toBe(0)
  }],
  ['R39d', '規格已有 checks.reviewer，cold_read 帶 grok＋sub → 審查者 CLI 執行 0 次', { pin: PIN }, rs('grok', 'sub'), k => noRun(k)],
  ['R39e', "首次 cold_read 帶 grok＋api、有 XAI_API_KEY、`$.ui.ask` 答不同意 → CLI 審查 0 次", { answer: '不同意' }, rs('grok', 'api'), k => {
    expect(k.asked).toHaveLength(1)
    noRun(k)
  }],
  ['R39f', "首次 cold_read 帶 grok＋api、有 XAI_API_KEY、`$.ui.ask` 答同意 → 執行 grok", {}, rs('grok', 'api'), k => {
    only(k)
    expect(exe(k)).toBe('grok')
  }],
  ['R39g', "首次 cold_read 帶 grok＋api、有 XAI_API_KEY、`$.ui.ask` reject → CLI 審查 0 次", { answer: 'reject' }, rs('grok', 'api'), k => {
    expect(k.asked).toHaveLength(1)
    noRun(k)
  }],
  ['R39h', "kind 為 discussion 帶 reviewer 'grok'、billing 'sub' → 審查者 CLI 執行 0 次", {}, { kind: 'discussion', reviewer: 'grok', billing: 'sub' }, k => noRun(k)],
  ['R39i', '首次 cold_read 帶 grok＋api、專案已在 approved_api_projects → `$.ui.ask` 呼叫 1 次', { g: { approved_api_projects: ['/repo'] } }, rs('grok', 'api'), k => expect(k.asked).toHaveLength(1)],
  ['R39j', "首次 cold_read 只帶 reviewer 'grok'、未帶 billing → 審查者 CLI 執行 0 次", {}, { ...COLD, reviewer: 'grok' }, k => noRun(k)],
  ['R39k', "首次 cold_read 只帶 reviewer 'grok'、未帶 billing → run_reviewer 回報錯誤", {}, { ...COLD, reviewer: 'grok' }, (_k, r) => err(r)],
  ['R39l', "首次 cold_read 只帶 billing 'sub'、未帶 reviewer → 審查者 CLI 執行 0 次", {}, { ...COLD, billing: 'sub' }, k => noRun(k)],
  ['R39m', "首次 cold_read 只帶 billing 'sub'、未帶 reviewer → run_reviewer 回報錯誤", {}, { ...COLD, billing: 'sub' }, (_k, r) => err(r)],
  ["R39n", "全域檔 codex＋sub＋'m1'，首次 cold_read 帶 grok＋sub → grok 的 argv 不含 'm1'", { g: { reviewer: 'codex', billing: 'sub', model: 'm1' } }, rs('grok', 'sub'), k => {
    expect(exe(k)).toBe('grok')
    expect(only(k)).not.toContain('m1')
  }],
  ["R39o", "全域檔 codex＋api＋'m1'，首次 cold_read 帶 codex＋sub → codex 的 argv 不含 'm1'", { g: { reviewer: 'codex', billing: 'api', model: 'm1' } }, rs('codex', 'sub'), k => {
    expect(exe(k)).toBe('codex')
    expect(only(k)).not.toContain('m1')
  }],
  ["R39p", "專案檔 codex＋sub＋'m2'，首次 cold_read 帶 grok＋sub → grok 的 argv 不含 'm2'", { p: { reviewer: 'codex', billing: 'sub', model: 'm2' } }, rs('grok', 'sub'), k => {
    expect(exe(k)).toBe('grok')
    expect(only(k)).not.toContain('m2')
  }],
  ['R39q', '規格已有 checks.reviewer，cold_read 帶 grok＋sub → run_reviewer 回報錯誤', { pin: PIN }, rs('grok', 'sub'), (_k, r) => err(r)],
  ["R39r", "kind 為 discussion 帶 reviewer 'grok'、billing 'sub' → run_reviewer 回報錯誤", {}, { kind: 'discussion', reviewer: 'grok', billing: 'sub' }, (_k, r) => err(r)],
  ["R39s", "kind 為 code_review 帶 reviewer 'grok'、billing 'sub' → 審查者 CLI 執行 0 次", {}, { kind: 'code_review', reviewer: 'grok', billing: 'sub' }, k => noRun(k)],
  ["R39t", "kind 為 code_review 帶 reviewer 'grok'、billing 'sub' → run_reviewer 回報錯誤", {}, { kind: 'code_review', reviewer: 'grok', billing: 'sub' }, (_k, r) => err(r)],
  ["R39u", "規格已有 checks.reviewer，cold_read 只帶 billing 'sub' → 審查者 CLI 執行 0 次", { pin: PIN }, { ...COLD, billing: 'sub' }, k => noRun(k)],
  ["R39v", "kind 為 discussion 只帶 billing 'sub' → 審查者 CLI 執行 0 次", {}, { kind: 'discussion', billing: 'sub' }, k => noRun(k)],
  ['R39w', 'checks.reviewer 為 codex＋sub，cold_read 帶相同的 codex＋sub → 審查者 CLI 執行 0 次', { pin: PIN }, rs('codex', 'sub'), k => noRun(k)],
  ['R39x', '首次 cold_read 帶 grok＋api、`$.ui.ask` 答同意 → 全域檔 approved_api_projects 不變', { g: { approved_api_projects: ['/p'] } }, rs('grok', 'api'), k => {
    expect(k.asked).toHaveLength(1)
    expect(k.spawns).toHaveLength(1)
    expect(globalOf(k).approved_api_projects).toEqual(['/p'])
    expect(configWrites(k)).toBe(0)
  }],
])
test("R39y：全域檔 codex＋'m1'，首次 cold_read 帶 grok＋sub、Jev 0.9 → model grok-4.7、effort xhigh", async ($, on) => {
  const k = await setup($, on, { env: { ...KEYS, ...TS_KEY }, g: { reviewer: 'codex', model: 'm1' }, ...jev(0.9) })
  await run($, rs('grok', 'sub'))
  const argv = only(k)
  expect(adjacent(argv, '-m', 'grok-4.7')).toBe(true)
  expect(adjacent(argv, '--reasoning-effort', 'xhigh')).toBe(true)
})

// ───────────────────────── R49：改選成功後固定；api 要先同意 ─────────────────────────

table([
  ['R49', "全域檔 codex＋sub，首次 cold_read 帶 grok＋sub 成功 → checks.reviewer 存 grok、sub", { g: { reviewer: 'codex', billing: 'sub' } }, rs('grok', 'sub'), k =>
    expect(specOf(k).checks.reviewer).toMatchObject({ reviewer: 'grok', billing: 'sub' })],
  ['R49b', '首次 cold_read 帶 grok＋sub 成功、Jev 0.9 → checks.reviewer 存 grok-4.7、xhigh', { env: { ...KEYS, ...TS_KEY }, ...jev(0.9) }, rs('grok', 'sub'), k =>
    expect(specOf(k).checks.reviewer).toEqual({ reviewer: 'grok', billing: 'sub', model: 'grok-4.7', effort: 'xhigh' })],
  ['R49c', '首次 cold_read 帶 grok＋api、`$.ui.ask` 答同意、成功 → checks.reviewer 存 grok、api', {}, rs('grok', 'api'), k => {
    expect(k.asked).toHaveLength(1)
    expect(specOf(k).checks.reviewer).toMatchObject({ reviewer: 'grok', billing: 'api' })
  }],
  ['R49d', '首次 cold_read 帶 grok＋api、`$.ui.ask` 答不同意 → 規格檔沒有 checks.reviewer', { answer: '不同意' }, rs('grok', 'api'), k => {
    expect(k.asked).toHaveLength(1)
    expect(specOf(k).checks.reviewer).toBeUndefined()
  }],
  ['R49e', '首次 cold_read 帶 grok＋api、`$.ui.ask` reject → 規格檔沒有 checks.reviewer', { answer: 'reject' }, rs('grok', 'api'), k => {
    expect(k.asked).toHaveLength(1)
    expect(specOf(k).checks.reviewer).toBeUndefined()
  }],
  ['R49f', '專案檔 grok＋api 未核准，首次 cold_read 帶 gemini＋api → `$.ui.ask` 呼叫 1 次', { p: GROK_API }, rs('gemini', 'api'), k => expect(k.asked).toHaveLength(1)],
  ['R49g', '專案檔 grok＋api 未核准，首次 cold_read 帶 grok＋sub → `$.ui.ask` 呼叫 0 次', { p: GROK_API }, rs('grok', 'sub'), k => {
    expect(k.asked).toHaveLength(0)
    expect(k.spawns).toHaveLength(1)
  }],
])
test('R49h：首次 cold_read 帶 grok＋api 答同意成功，第 2 次 cold_read → `$.ui.ask` 再呼叫 1 次（改選不寫核准；2026-12-02 起固定的 api 執行前問一次）', async ($, on) => {
  const k = await setup($, on, { env: KEYS, status: 'draft' })
  await run($, rs('grok', 'api'))
  expect(k.asked).toHaveLength(1)
  await run($, COLD)
  expect(k.asked).toHaveLength(2)
  expect(k.spawns).toHaveLength(2)
  expect(exe(k, 1)).toBe('grok')
})

// ───────────────────────── R50：改選的執行內容 ─────────────────────────

const P_GROK_API = { p: GROK_API }
table([
  ['R50', '專案檔 grok＋api 未核准，首次 cold_read 帶 gemini＋api、答同意 → 執行 agy', P_GROK_API, rs('gemini', 'api'), k => {
    only(k)
    expect(exe(k)).toBe('agy')
  }],
  ['R50b', '專案檔 grok＋api 未核准，首次 cold_read 帶 gemini＋api、答同意 → grok 審查執行 0 次', P_GROK_API, rs('gemini', 'api'), k => {
    expect(k.spawns).toHaveLength(1)
    expect(k.spawns.filter(s => stripEnv(s.argv)[0] === 'grok')).toHaveLength(0)
  }],
  ['R50c', '專案檔 grok＋api 未核准，首次 cold_read 帶 gemini＋api、答同意 → approved_api_projects 不變', { ...P_GROK_API, g: { approved_api_projects: ['/p'] } }, rs('gemini', 'api'), k => {
    expect(k.spawns).toHaveLength(1)
    expect(globalOf(k).approved_api_projects).toEqual(['/p'])
    expect(configWrites(k)).toBe(0)
  }],
  ['R50d', "首次 cold_read 帶 gemini＋api、答同意 → argv 含相鄰元素 '--settings'、'{\"modelProvider\":\"gemini\"}'", {}, rs('gemini', 'api'), k =>
    expect(adjacent(only(k), '--settings', '{"modelProvider":"gemini"}')).toBe(true)],
  ['R50e', '首次 cold_read 帶 grok＋api、答同意 → env 含 GROK_AUTH_PATH', {}, rs('grok', 'api'), k => {
    only(k)
    expect(k.spawns[0].env?.GROK_AUTH_PATH).toBeTruthy()
  }],
  ["R50f", "首次 cold_read 帶 grok＋api、答同意 → argv 不含 '-u'", {}, rs('grok', 'api'), k => expect(only(k)).not.toContain('-u')],
  ["R50g", "全域檔 grok＋sub，首次 cold_read 帶 codex＋api、答同意 → codex 的 argv 不含 '-u'", { g: GROK_SUB }, rs('codex', 'api'), k => {
    expect(exe(k)).toBe('codex')
    expect(only(k)).not.toContain('-u')
  }],
  ['R50h', '首次 cold_read 帶 mycli＋api、MY_KEY 有值、答同意 → 執行 custom.mycli.api 的 argv', { g: { custom: MYCLI } }, rs('mycli', 'api'), myApi],
  ['R50i', '全域檔 codex＋api，首次 cold_read 帶 codex＋sub → argv 以 env -u CODEX_API_KEY 開頭', { g: { reviewer: 'codex', billing: 'api' } }, rs('codex', 'sub'), k =>
    expect(only(k).slice(0, 3)).toEqual(['env', '-u', 'CODEX_API_KEY'])],
  ['R50j', '專案檔 grok＋api 未核准，首次 cold_read 帶 grok＋sub → argv 以 env -u XAI_API_KEY 開頭', P_GROK_API, rs('grok', 'sub'), k =>
    expect(only(k).slice(0, 3)).toEqual(['env', '-u', 'XAI_API_KEY'])],
  ['R50k', '首次 cold_read 帶 grok＋api、`$.ui.ask` 答不同意 → run_reviewer 回報失敗', { answer: '不同意' }, rs('grok', 'api'), (_k, r) => failure(r)],
  ['R50l', '首次 cold_read 帶 grok＋api、`$.ui.ask` reject → run_reviewer 回報失敗', { answer: 'reject' }, rs('grok', 'api'), (_k, r) => failure(r)],
  ["R50m", "規格已有 checks.reviewer，cold_read 只帶 billing 'sub' → run_reviewer 回報錯誤", { pin: PIN }, { ...COLD, billing: 'sub' }, (_k, r) => err(r)],
  ["R50n", "kind 為 discussion 只帶 billing 'sub' → run_reviewer 回報錯誤", {}, { kind: 'discussion', billing: 'sub' }, (_k, r) => err(r)],
  ['R50o', 'checks.reviewer 為 codex＋sub，cold_read 帶相同的 codex＋sub → run_reviewer 回報錯誤', { pin: PIN }, rs('codex', 'sub'), (_k, r) => err(r)],
  ["R50p", "首次 cold_read 帶 reviewer 'foo'、billing 'sub' → run_reviewer 回報錯誤", {}, rs('foo', 'sub'), (_k, r) => err(r)],
  ["R50q", "首次 cold_read 帶 reviewer 'foo'、billing 'sub' → 審查者 CLI 執行 0 次", {}, rs('foo', 'sub'), k => noRun(k)],
  ["R50r", "首次 cold_read 帶 reviewer 'grok'、billing 'free' → run_reviewer 回報錯誤", {}, rs('grok', 'free'), (_k, r) => err(r)],
  ["R50s", "首次 cold_read 帶 reviewer 'grok'、billing 'free' → 審查者 CLI 執行 0 次", {}, rs('grok', 'free'), k => noRun(k)],
  ['R50t', '首次 cold_read 帶 mycli＋sub → 執行 custom.mycli.sub 的 argv', { g: { custom: MYCLI } }, rs('mycli', 'sub'), k =>
    expect(stripEnv(only(k)).slice(0, 2)).toEqual(['mycli', '-p'])],
])

// ───────────────────────── R54：各家改選＋api 的 argv ─────────────────────────

table([
  ['R54', "專案檔 grok＋api 未核准，首次 cold_read 帶 gemini＋api、答同意 → argv 含 '--settings'", P_GROK_API, rs('gemini', 'api'), k => expect(only(k)).toContain('--settings')],
  ['R54b', "專案檔 grok＋api 未核准，首次 cold_read 帶 gemini＋api、答同意 → argv 不含 '-u'", P_GROK_API, rs('gemini', 'api'), k => {
    expect(exe(k)).toBe('agy')
    expect(only(k)).not.toContain('-u')
  }],
  ['R54c', "首次 cold_read 帶 gemini＋api、答同意 → argv 不含 '-u'", {}, rs('gemini', 'api'), k => {
    expect(exe(k)).toBe('agy')
    expect(only(k)).not.toContain('-u')
  }],
  ['R54d', "首次 cold_read 帶 mycli＋api、MY_KEY 有值、答同意 → argv 不含 '-u'", { g: { custom: MYCLI } }, rs('mycli', 'api'), k => {
    myApi(k)
    expect(only(k)).not.toContain('-u')
  }],
  ['R54e', '首次 cold_read 帶 mycli＋api、MY_KEY 有值、答同意 → custom.mycli.sub 執行 0 次', { g: { custom: MYCLI } }, rs('mycli', 'api'), k => {
    expect(k.spawns).toHaveLength(1)
    expect(k.spawns.filter(s => s.argv.includes('-p'))).toHaveLength(0)
  }],
  ['R54f', '專案檔 grok＋api 未核准，首次 cold_read 帶 mycli＋api、答同意 → 執行 custom.mycli.api', { ...P_GROK_API, g: { custom: MYCLI } }, rs('mycli', 'api'), myApi],
  ['R54g', "專案檔 grok＋api 未核准，首次 cold_read 帶 mycli＋api、答同意 → argv 不含 '-u'", { ...P_GROK_API, g: { custom: MYCLI } }, rs('mycli', 'api'), k => {
    myApi(k)
    expect(only(k)).not.toContain('-u')
  }],
])
