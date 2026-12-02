// run_reviewer 組出的指令：各家 argv、計費方式的環境處理、key 不外洩、cold_read 的結論行要求。
import { test, expect } from 'claude-code/testing'

import { SPEC_ID, adjacent, run, setup, stripEnv, type Kit, type Reply, type World } from './testkit'

const j = JSON.stringify
const KEY = { TYPESAFE_API_KEY: 'tk' }
const jev = (n: number): Pick<World, 'fetch'> => ({
  fetch: () => ({ status: 200, text: j({ answers: { needs_deep_reasoning: { noul: n } } }) }),
})
const only = (k: Kit) => {
  expect(k.spawns).toHaveLength(1)
  return k.spawns[0].argv
}
const cli = (c: Record<string, unknown>) => ({ custom: { mycli: { prompt: 'stdin', api_key_env: 'MY_KEY', ...c } }, reviewer: 'mycli' })
const COLD = { kind: 'cold_read', spec_id: SPEC_ID, item_count: 1 }

// ───────────────────────── R21–R23：三家的 argv ─────────────────────────

test('R21：codex → argv 含 exec -s read-only --skip-git-repo-check --ephemeral -o', async ($, on) => {
  const k = await setup($, on)
  await run($)
  const a = only(k)
  const i = a.indexOf('exec')
  expect(i).toBeGreaterThan(0)
  expect(a.slice(i, i + 6)).toEqual(['exec', '-s', 'read-only', '--skip-git-repo-check', '--ephemeral', '-o'])
  expect(a[i + 6]).toBe('/tmp/s1-2/out.txt')
})
test("R21b：codex、discussion、content 'C' → argv 最後一個元素為 '-'，stdin 為 'C'", async ($, on) => {
  const k = await setup($, on)
  await run($)
  expect(only(k).at(-1)).toBe('-')
  expect(k.spawns[0].input).toBe('C')
})
test("R21c：codex 的 -o 檔內容為 'A'、stdout 為 'B' → 回傳的審查者輸出為 'A'", async ($, on) => {
  await setup($, on, { reply: { out: 'A', stdout: 'B' } })
  const r = await run($)
  expect(r.endsWith('\n\nA')).toBe(true)
  expect(r).not.toContain('B')
})
test("R21d：codex 指定 model 'm1' → argv 含相鄰元素 '-m'、'm1'", async ($, on) => {
  const k = await setup($, on, { g: { model: 'm1' } })
  await run($)
  expect(adjacent(only(k), '-m', 'm1')).toBe(true)
})
test('R21e：codex 檔位 effort 為 high → argv 含相鄰元素 -c、model_reasoning_effort=high', async ($, on) => {
  const k = await setup($, on, { env: KEY, ...jev(0.9) })
  await run($)
  expect(adjacent(only(k), '-c', 'model_reasoning_effort=high')).toBe(true)
})

const grok = { g: { reviewer: 'grok' } }
test("R22：grok、discussion、content 'C' → argv 含相鄰 --prompt-file、內容為 'C' 的檔案路徑", async ($, on) => {
  const k = await setup($, on, grok)
  await run($)
  const a = only(k)
  const i = a.indexOf('--prompt-file')
  expect(i).toBeGreaterThan(0)
  expect(k.spawns[0].files[a[i + 1]]).toBe('C')
})
test("R22b：grok → argv 含相鄰元素 '--sandbox'、'read-only'", async ($, on) => {
  const k = await setup($, on, grok)
  await run($)
  expect(adjacent(only(k), '--sandbox', 'read-only')).toBe(true)
})
test("R22c：grok 指定 model 'm1' → argv 含相鄰元素 '-m'、'm1'", async ($, on) => {
  const k = await setup($, on, { g: { reviewer: 'grok', model: 'm1' } })
  await run($)
  expect(adjacent(only(k), '-m', 'm1')).toBe(true)
})
test("R22d：grok 檔位 effort 為 xhigh → argv 含相鄰元素 '--reasoning-effort'、'xhigh'", async ($, on) => {
  const k = await setup($, on, { ...grok, env: KEY, ...jev(0.9) })
  await run($)
  expect(adjacent(only(k), '--reasoning-effort', 'xhigh')).toBe(true)
})
test("R22e：grok 的 stdout 為 'B' → 回傳的審查者輸出為 'B'", async ($, on) => {
  await setup($, on, { ...grok, reply: { stdout: 'B' } })
  expect((await run($)).endsWith('\n\nB')).toBe(true)
})
test('R22f：grok → argv 含 --no-memory --disable-web-search --no-subagents', async ($, on) => {
  const k = await setup($, on, grok)
  await run($)
  const a = only(k)
  for (const f of ['--no-memory', '--disable-web-search', '--no-subagents']) expect(a).toContain(f)
})
test("R22g：gemini 的 stdout 為 'B' → 回傳的審查者輸出為 'B'", async ($, on) => {
  await setup($, on, { g: { reviewer: 'gemini' }, reply: { stdout: 'B' } })
  expect((await run($)).endsWith('\n\nB')).toBe(true)
})
test("R22h：custom.mycli 的 stdout 為 'B' → 回傳的審查者輸出為 'B'", async ($, on) => {
  await setup($, on, { g: cli({ sub: ['x'] }), reply: { stdout: 'B' } })
  expect((await run($)).endsWith('\n\nB')).toBe(true)
})

test("R23：gemini、discussion、content 'C' → argv 依序含 agy、--sandbox、相鄰的 -p 與 C", async ($, on) => {
  const k = await setup($, on, { g: { reviewer: 'gemini' } })
  await run($)
  const a = only(k)
  expect(a.indexOf('agy')).toBeGreaterThanOrEqual(0)
  expect(a.indexOf('--sandbox')).toBe(a.indexOf('agy') + 1)
  expect(adjacent(a, '-p', 'C')).toBe(true)
  expect(a.indexOf('-p')).toBeGreaterThan(a.indexOf('--sandbox'))
})
test("R23b：gemini 指定 model 'm1' → argv 含相鄰元素 '--model'、'm1'", async ($, on) => {
  const k = await setup($, on, { g: { reviewer: 'gemini', model: 'm1' } })
  await run($)
  expect(adjacent(only(k), '--model', 'm1')).toBe(true)
})
test("R23c：gemini 檔位選深 → argv 任一元素都不含 'effort'", async ($, on) => {
  const k = await setup($, on, { g: { reviewer: 'gemini' }, env: KEY, ...jev(0.9) })
  await run($)
  const a = only(k)
  expect(adjacent(a, '--model', 'gemini-4-carbon-high')).toBe(true) // 確實選了深檔
  expect(a.some(x => x.includes('effort'))).toBe(false)
})

// ───────────────────────── R24、R26：api 計費的 key 不外洩、不誤刪 ─────────────────────────

type Api = { w: World; key: string }
const apis: Record<string, Api> = {
  grok: { w: { g: { reviewer: 'grok', billing: 'api' }, env: { XAI_API_KEY: 'secret' } }, key: 'secret' },
  codex: { w: { g: { reviewer: 'codex', billing: 'api' }, env: { CODEX_API_KEY: 'secret' } }, key: 'secret' },
  gemini: { w: { g: { reviewer: 'gemini', billing: 'api' }, env: { GEMINI_API_KEY: 'secret' } }, key: 'secret' },
  custom: { w: { g: { ...cli({ api: ['x', 'a'] }), billing: 'api' }, env: { MY_KEY: 'secret' } }, key: 'secret' },
}
const argvClean = (k: Kit, v: string) => {
  expect(only(k).some(x => x.includes(v))).toBe(false)
  expect(k.runs.flat().some(x => x.includes(v))).toBe(false)
}
const filesClean = (k: Kit, v: string) => {
  only(k)
  expect(k.wrote.some(w => w.text.includes(v))).toBe(false)
  expect(Object.values(k.spawns[0].files).some(t => t.includes(v))).toBe(false)
  expect([...k.files.values()].some(t => t.includes(v))).toBe(false)
}
for (const [id, who, check] of [
  ['R24', 'grok', argvClean],
  ['R24e', 'gemini', argvClean],
  ['R24f', 'custom', argvClean],
  ['R26', 'codex', argvClean],
  ['R24b', 'grok', filesClean],
  ['R24g', 'codex', filesClean],
  ['R24h', 'gemini', filesClean],
  ['R24i', 'custom', filesClean],
] as const) {
  const what = check === argvClean ? '執行的 argv 任一元素都不含' : '寫入的檔案內容都不含'
  test(`${id}：${who} api、key 為 'secret' → ${what} 'secret'`, async ($, on) => {
    const k = await setup($, on, apis[who].w)
    await run($)
    check(k, 'secret')
  })
}

// 失敗時 CLI 輸出含 key → 回傳不含 key
const leaks: [string, string, string, 'stdout' | 'stderr' | 'out'][] = [
  ['R24c', 'grok', 'secret', 'stderr'],
  ['R24d', 'grok', 'secret', 'stdout'],
  ['R24j', 'codex', 'secret', 'stderr'],
  ['R24k', 'codex', 'secret', 'stdout'],
  ['R24p', 'codex', 'secret', 'out'],
  ['R24l', 'gemini', 's3', 'stderr'],
  ['R24m', 'gemini', 's3', 'stdout'],
  ['R24n', 'custom', 'secret', 'stderr'],
  ['R24o', 'custom', 'secret', 'stdout'],
]
for (const [id, who, v, where] of leaks) {
  test(`${id}：${who} api 失敗時 ${where} 含 '${v}' → 回傳不含 '${v}'`, async ($, on) => {
    const w = { ...apis[who].w, env: { ...apis[who].w.env } }
    const keyName = Object.keys(w.env!)[0]
    w.env![keyName] = v
    const reply: Reply = { code: 1, out: '', [where]: `boom ${v} end` }
    await setup($, on, { ...w, reply })
    const r = await run($)
    expect(r.startsWith('審查失敗：')).toBe(true)
    expect(r).toContain('退出碼 1')
    expect(r).toContain('boom *** end') // 確實是遮蔽而非把輸出整段丟掉
    expect(r).not.toContain(v)
  })
}

// ───────────────────────── R25、R26：sub 前置 env -u、api 不前置 ─────────────────────────

test('R25：codex＋sub → argv 以 env -u CODEX_API_KEY -u OPENAI_API_KEY codex 開頭', async ($, on) => {
  const k = await setup($, on)
  await run($)
  expect(only(k).slice(0, 6)).toEqual(['env', '-u', 'CODEX_API_KEY', '-u', 'OPENAI_API_KEY', 'codex'])
})
test('R25b：grok＋sub → argv 以 env -u XAI_API_KEY -u GROK_CODE_XAI_API_KEY grok 開頭', async ($, on) => {
  const k = await setup($, on, grok)
  await run($)
  expect(only(k).slice(0, 6)).toEqual(['env', '-u', 'XAI_API_KEY', '-u', 'GROK_CODE_XAI_API_KEY', 'grok'])
})
test('R25c：gemini＋sub → argv 以 env -u GEMINI_API_KEY agy 開頭', async ($, on) => {
  const k = await setup($, on, { g: { reviewer: 'gemini' } })
  await run($)
  expect(only(k).slice(0, 4)).toEqual(['env', '-u', 'GEMINI_API_KEY', 'agy'])
})
test("R25d：custom.mycli 的 api_key_env 為 'MY_KEY'、sub → argv 以 env -u MY_KEY 開頭", async ($, on) => {
  const k = await setup($, on, { g: cli({ sub: ['x'] }) })
  await run($)
  expect(only(k).slice(0, 4)).toEqual(['env', '-u', 'MY_KEY', 'x'])
})
test("R25e：gemini＋sub → argv 不含 '--settings'", async ($, on) => {
  const k = await setup($, on, { g: { reviewer: 'gemini' } })
  await run($)
  expect(only(k)).toContain('agy')
  expect(only(k)).not.toContain('--settings')
})
test('R25f：grok＋sub → $.process.spawn 的 env 沒有 GROK_AUTH_PATH', async ($, on) => {
  const k = await setup($, on, grok)
  await run($)
  only(k)
  expect(k.spawns[0].env?.GROK_AUTH_PATH).toBeUndefined()
})
test("R26b：gemini＋api → argv 含相鄰元素 '--settings'、'{\"modelProvider\":\"gemini\"}'", async ($, on) => {
  const k = await setup($, on, apis.gemini.w)
  await run($)
  expect(adjacent(only(k), '--settings', '{"modelProvider":"gemini"}')).toBe(true)
})
test('R26c：grok＋api → env.GROK_AUTH_PATH 指向暫存目錄中不存在的檔', async ($, on) => {
  const k = await setup($, on, apis.grok.w)
  await run($)
  only(k)
  const p = k.spawns[0].env?.GROK_AUTH_PATH
  expect(p).toMatch(/^\/tmp\/s1-[12]\//)
  expect(k.spawns[0].files[p!]).toBeUndefined()
  expect(k.wrote.map(w => w.path)).not.toContain(p)
})
test("R26g：codex＋api → argv 不含相鄰元素 '-u'、'CODEX_API_KEY'", async ($, on) => {
  const k = await setup($, on, apis.codex.w)
  await run($)
  expect(only(k)[0]).toBe('codex')
  expect(adjacent(only(k), '-u', 'CODEX_API_KEY')).toBe(false)
})
test("R26h：grok＋api → argv 不含 '-u'", async ($, on) => {
  const k = await setup($, on, apis.grok.w)
  await run($)
  expect(only(k)[0]).toBe('grok')
  expect(only(k)).not.toContain('-u')
})
test("R26i：gemini＋api → argv 不含 '-u'", async ($, on) => {
  const k = await setup($, on, apis.gemini.w)
  await run($)
  expect(only(k)[0]).toBe('agy')
  expect(only(k)).not.toContain('-u')
})
test("R26j：custom.mycli 的 api_key_env 為 MY_KEY、api argv 為 ['x','a'] → argv 不含 '-u'", async ($, on) => {
  const k = await setup($, on, apis.custom.w)
  await run($)
  expect(only(k)).toEqual(['x', 'a'])
})
test("R26k：codex＋api → argv 不含相鄰元素 '-u'、'OPENAI_API_KEY'", async ($, on) => {
  const k = await setup($, on, apis.codex.w)
  await run($)
  expect(only(k)[0]).toBe('codex')
  expect(adjacent(only(k), '-u', 'OPENAI_API_KEY')).toBe(false)
})

// ───────────────────────── R34：prompt 內容與結論行要求 ─────────────────────────

const AGREE = '結論：同意'
const OBJECT = '結論：仍有意見'
/** 各家把 prompt 放在哪裡 */
const promptOf: Record<string, (k: Kit) => string> = {
  codex: k => k.spawns[0].input ?? '',
  grok: k => {
    const a = k.spawns[0].argv
    return k.spawns[0].files[a[a.indexOf('--prompt-file') + 1]]
  },
  gemini: k => {
    const a = k.spawns[0].argv
    return a[a.indexOf('-p') + 1]
  },
  stdin: k => k.spawns[0].input ?? '',
  arg: k => stripEnv(k.spawns[0].argv)[1],
  file: k => k.spawns[0].files[stripEnv(k.spawns[0].argv)[1]],
}
const worlds: Record<string, World> = {
  codex: {},
  grok: { g: { reviewer: 'grok' } },
  gemini: { g: { reviewer: 'gemini' } },
  stdin: { g: cli({ sub: ['x'] }) },
  arg: { g: cli({ prompt: 'arg', sub: ['x', '{prompt}'] }) },
  file: { g: cli({ prompt: 'file', sub: ['x', '{prompt_file}'] }) },
}
for (const [id, who, phrase] of [
  ['R34j', 'codex', AGREE],
  ['R34k', 'codex', OBJECT],
  ['R34l', 'grok', OBJECT],
  ['R34m', 'gemini', OBJECT],
  ['R34n', 'stdin', OBJECT],
  ['R34p', 'arg', OBJECT],
  ['R34q', 'file', OBJECT],
  ['R34v', 'grok', AGREE],
  ['R34w', 'gemini', AGREE],
  ['R34x', 'arg', AGREE],
] as const) {
  test(`${id}：${who}、cold_read、content 'C' → prompt 在 'C' 之後含「${phrase}」`, async ($, on) => {
    const k = await setup($, on, worlds[who])
    await run($, COLD)
    only(k)
    const p = promptOf[who](k)
    expect(p.startsWith('C')).toBe(true)
    expect(p.slice(1)).toContain(phrase)
  })
}
test("R34h：codex、kind 為 code_review、content 'C' → stdin 為 'C'", async ($, on) => {
  const k = await setup($, on)
  await run($, { kind: 'code_review' })
  only(k)
  expect(k.spawns[0].input).toBe('C')
})
test("R34i：codex、kind 為 cold_read、content 'C' → stdin 以 'C' 開頭", async ($, on) => {
  const k = await setup($, on)
  await run($, COLD)
  only(k)
  expect(k.spawns[0].input?.startsWith('C')).toBe(true)
  expect(k.spawns[0].input).not.toBe('C') // cold_read 有附加結論行要求
})
