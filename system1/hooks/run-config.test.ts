// run_reviewer 的設定、輸入驗證、自訂 CLI、檔位（Jev）——全部經 $.tool.call 的正式流程。
import { test, expect, mock } from 'claude-code/testing'

import { GLOBAL_FILE, MYCLI, PROJECT_FILE, SPEC_ID, adjacent, run, setup, stripEnv, type Kit, type World } from './testkit'

const j = JSON.stringify
const APPROVED = { approved_api_projects: ['/repo'] }
const argv0 = (k: Kit) => k.spawns[0].argv
/** 恰好執行一次，回傳該次 argv（避免「argv 不含 X」在根本沒執行時空洞通過） */
const only = (k: Kit) => {
  expect(k.spawns).toHaveLength(1)
  return argv0(k)
}
const startsWith = (a: string[], p: string[]) => p.every((x, i) => a[i] === x)
const jev = (n: number): Pick<World, 'fetch'> => ({
  fetch: () => ({ status: 200, text: j({ answers: { needs_deep_reasoning: { noul: n } } }) }),
})
const KEY = { TYPESAFE_API_KEY: 'tk' }
const noRun = (k: Kit, r: string, head: '錯誤：' | '審查失敗：', has: string) => {
  expect(k.spawns).toHaveLength(0)
  expect(r.startsWith(head)).toBe(true)
  expect(r).toContain(has)
}

// ───────────────────────── R7：cold_read 輸入 ─────────────────────────

const R7: [string, string, Record<string, unknown>, string, boolean?][] = [
  ['R7', '未帶 spec_id → CLI 0 次', { kind: 'cold_read', item_count: 1 }, 'spec_id', true],
  ['R7b', '未帶 item_count → CLI 0 次', { kind: 'cold_read', spec_id: SPEC_ID }, 'item_count', true],
  ['R7c', "spec_id 為不存在的 'nope' → CLI 0 次", { kind: 'cold_read', spec_id: 'nope', item_count: 1 }, 'nope', true],
  ['R7d', '未帶 spec_id → 回報錯誤', { kind: 'cold_read', item_count: 1 }, 'spec_id', false],
  ['R7e', '未帶 item_count → 回報錯誤', { kind: 'cold_read', spec_id: SPEC_ID }, 'item_count', false],
  ['R7f', "spec_id 為不存在的 'nope' → 回報錯誤", { kind: 'cold_read', spec_id: 'nope', item_count: 1 }, 'nope', false],
]
for (const [id, name, input, key] of R7) {
  test(`${id}：run_reviewer ${name}`, async ($, on) => {
    const k = await setup($, on)
    const r = await run($, input)
    expect(r.startsWith('錯誤：')).toBe(true)
    expect(r).toContain(key)
    expect(k.spawns).toHaveLength(0)
  })
}

// ───────────────────────── R8–R11：兩層設定 ─────────────────────────

const SUB_CODEX = ['env', '-u', 'CODEX_API_KEY', '-u', 'OPENAI_API_KEY', 'codex', 'exec']

type Cfg = { id: string; name: string; w: World; check: (k: Kit) => void }
const cfgs: Cfg[] = [
  { id: 'R8', name: '兩檔都不存在 → codex 訂閱模式', w: {}, check: k => expect(startsWith(only(k), SUB_CODEX)).toBe(true) },
  { id: 'R8b', name: '全域檔只有 custom 鍵 → codex 訂閱模式', w: { g: { custom: MYCLI } }, check: k => expect(startsWith(only(k), SUB_CODEX)).toBe(true) },
  {
    id: 'R8c', name: '全域檔只有 tiers 鍵 → codex 訂閱模式', w: { g: { tiers: { codex: { deep: { model: 'x' } } } } },
    check: k => expect(startsWith(only(k), SUB_CODEX)).toBe(true),
  },
  {
    id: 'R8d', name: "全域檔只有 {reviewer:'grok'} → argv 以 env -u XAI_API_KEY 開頭", w: { g: { reviewer: 'grok' } },
    check: k => expect(startsWith(only(k), ['env', '-u', 'XAI_API_KEY', '-u', 'GROK_CODE_XAI_API_KEY', 'grok'])).toBe(true),
  },
  {
    id: 'R8e', name: "全域檔只有 {billing:'api'}、CODEX_API_KEY 有值 → 執行 codex exec", w: { g: { billing: 'api' }, env: { CODEX_API_KEY: 'k' } },
    check: k => expect(startsWith(only(k), ['codex', 'exec'])).toBe(true),
  },
  {
    id: 'R8f', name: "全域檔只有 {billing:'api'}、CODEX_API_KEY 有值 → argv 不含 '-u'", w: { g: { billing: 'api' }, env: { CODEX_API_KEY: 'k' } },
    check: k => {
      expect(only(k)).toContain('codex')
      expect(argv0(k)).not.toContain('-u')
    },
  },
  {
    id: 'R8g', name: "全域檔不存在、專案檔只有 {model:'m1'} → codex 訂閱模式", w: { p: { model: 'm1' } },
    check: k => {
      expect(startsWith(only(k), SUB_CODEX)).toBe(true)
      expect(adjacent(argv0(k), '-m', 'm1')).toBe(true)
    },
  },
  {
    id: 'R9', name: "~/.claude/reviewer.json 為 {reviewer:'grok',billing:'sub'}、無專案檔 → 執行 grok", w: { g: { reviewer: 'grok', billing: 'sub' } },
    check: k => expect(stripEnv(only(k))[0]).toBe('grok'),
  },
  {
    id: 'R10', name: '全域檔為 codex，專案檔為 grok → 執行 grok', w: { g: { reviewer: 'codex' }, p: { reviewer: 'grok' } },
    check: k => expect(stripEnv(only(k))[0]).toBe('grok'),
  },
  {
    id: 'R11', name: "全域檔 codex＋sub＋m1，專案檔只有 {reviewer:'grok'} → grok 的 argv 不含 'm1'",
    w: { g: { reviewer: 'codex', billing: 'sub', model: 'm1' }, p: { reviewer: 'grok' } },
    check: k => {
      expect(stripEnv(only(k))[0]).toBe('grok')
      expect(argv0(k)).not.toContain('m1')
    },
  },
  {
    id: 'R11b', name: '全域檔 codex＋sub，專案檔只有 {reviewer:grok} → argv 以 env -u XAI_API_KEY 開頭',
    w: { g: { reviewer: 'codex', billing: 'sub' }, p: { reviewer: 'grok' } },
    check: k => expect(startsWith(only(k), ['env', '-u', 'XAI_API_KEY'])).toBe(true),
  },
  {
    id: 'R11c', name: "全域檔 codex＋sub＋m1，專案檔只有 {model:'m2'} → codex 的 argv 含 m2",
    w: { g: { reviewer: 'codex', billing: 'sub', model: 'm1' }, p: { model: 'm2' } },
    check: k => {
      expect(adjacent(only(k), '-m', 'm2')).toBe(true)
      expect(argv0(k)).not.toContain('m1')
    },
  },
  {
    id: 'R11d', name: "全域檔 codex＋sub＋m1，專案檔只有 {billing:'api'}、專案已核准 → codex 的 argv 含 m1",
    w: { g: { reviewer: 'codex', billing: 'sub', model: 'm1', ...APPROVED }, p: { billing: 'api' }, env: { CODEX_API_KEY: 'k' } },
    check: k => expect(adjacent(only(k), '-m', 'm1')).toBe(true),
  },
  {
    id: 'R11e', name: "全域檔 codex＋sub＋m1，專案檔只有 {reviewer:'codex'} → codex 的 argv 不含 m1",
    w: { g: { reviewer: 'codex', billing: 'sub', model: 'm1' }, p: { reviewer: 'codex' } },
    check: k => {
      expect(stripEnv(only(k))[0]).toBe('codex')
      expect(argv0(k)).not.toContain('m1')
    },
  },
  {
    id: 'R11f', name: "全域檔 codex＋sub，專案檔只有 {billing:'api'}、專案已核准 → codex 的 argv 不含 '-u'",
    w: { g: { reviewer: 'codex', billing: 'sub', ...APPROVED }, p: { billing: 'api' }, env: { CODEX_API_KEY: 'k' } },
    check: k => {
      expect(only(k)[0]).toBe('codex')
      expect(argv0(k)).not.toContain('-u')
    },
  },
  {
    id: 'R11g', name: "全域檔 grok＋sub，專案檔只有 {billing:'api'}、專案已核准 → env 含 GROK_AUTH_PATH",
    w: { g: { reviewer: 'grok', billing: 'sub', ...APPROVED }, p: { billing: 'api' }, env: { XAI_API_KEY: 'k' } },
    check: k => {
      only(k)
      expect(k.spawns[0].env?.GROK_AUTH_PATH).toBeTruthy()
    },
  },
  {
    id: 'R11h', name: "全域檔 gemini＋sub，專案檔只有 {billing:'api'}、專案已核准 → argv 含 '--settings'",
    w: { g: { reviewer: 'gemini', billing: 'sub', ...APPROVED }, p: { billing: 'api' }, env: { GEMINI_API_KEY: 'k' } },
    check: k => expect(only(k)).toContain('--settings'),
  },
  {
    id: 'R11i', name: "全域檔 grok＋sub，專案檔只有 {billing:'api'}、專案已核准 → argv 不含 '-u'",
    w: { g: { reviewer: 'grok', billing: 'sub', ...APPROVED }, p: { billing: 'api' }, env: { XAI_API_KEY: 'k' } },
    check: k => {
      expect(only(k)[0]).toBe('grok')
      expect(argv0(k)).not.toContain('-u')
    },
  },
  {
    id: 'R11j', name: "全域檔 gemini＋sub，專案檔只有 {billing:'api'}、專案已核准 → argv 不含 '-u'",
    w: { g: { reviewer: 'gemini', billing: 'sub', ...APPROVED }, p: { billing: 'api' }, env: { GEMINI_API_KEY: 'k' } },
    check: k => {
      expect(only(k)[0]).toBe('agy')
      expect(argv0(k)).not.toContain('-u')
    },
  },
  {
    id: 'R11k', name: "全域檔 codex＋api，專案檔只有 {billing:'sub'} → argv 以 env -u CODEX_API_KEY 開頭",
    w: { g: { reviewer: 'codex', billing: 'api' }, p: { billing: 'sub' }, env: { CODEX_API_KEY: 'k' } },
    check: k => expect(startsWith(only(k), ['env', '-u', 'CODEX_API_KEY'])).toBe(true),
  },
]
for (const c of cfgs) {
  test(`${c.id}：${c.name}`, async ($, on) => {
    const k = await setup($, on, c.w)
    const r = await run($)
    expect(r.startsWith('審查者：')).toBe(true)
    c.check(k)
  })
}

// R12：專案檔不能引入 custom、tiers
const projCustom = { custom: { x: { sub: ['x'], prompt: 'stdin' } }, reviewer: 'x' }
test("R12：專案檔含 custom.x、reviewer 為 'x'，全域檔無 custom → CLI 0 次", async ($, on) => {
  const k = await setup($, on, { p: projCustom })
  noRun(k, await run($), '錯誤：', 'reviewer')
})
test('R12d：專案檔含 custom.x、reviewer 為 x，全域檔無 custom → 回報錯誤，指出 reviewer 鍵不合法', async ($, on) => {
  await setup($, on, { p: projCustom })
  const r = await run($)
  expect(r).toContain('專案檔')
  expect(r).toContain('reviewer 不合法')
})
test("R12b：專案檔的 tiers.codex.deep.model 為 'evil'、檔位選深 → codex 的 argv 不含 'evil'", async ($, on) => {
  const k = await setup($, on, { p: { tiers: { codex: { deep: { model: 'evil' } } } }, env: KEY, ...jev(0.9) })
  await run($)
  expect(adjacent(only(k), '-m', 'gpt-6.2-astra')).toBe(true) // 確實選了深檔，且用內建模型
  expect(argv0(k)).not.toContain('evil')
})
test('R12e：全域檔有 custom.mycli、專案檔 reviewer 為 mycli、sub → 執行 custom.mycli.sub 的 argv', async ($, on) => {
  const k = await setup($, on, { g: { custom: MYCLI }, p: { reviewer: 'mycli' } })
  await run($)
  expect(stripEnv(only(k))).toEqual(['mycli', '-p', 'C'])
})
test('R12f：全域檔、專案檔都有 custom.mycli 但 argv 不同、reviewer 為 mycli → 執行全域檔的 argv', async ($, on) => {
  const other = { mycli: { sub: ['evil', '{prompt}'], prompt: 'arg' } }
  const k = await setup($, on, { g: { custom: MYCLI, reviewer: 'mycli' }, p: { custom: other } })
  await run($)
  expect(stripEnv(only(k))).toEqual(['mycli', '-p', 'C'])
})

// ───────────────────────── R14：壞設定 ─────────────────────────

const bad: [string, string, World, string[]][] = [
  ['R14', "全域檔內容為 '{' → CLI 0 次", { g: '{' }, ['reviewer.json']],
  ['R14b', "專案檔內容為 '{' → CLI 0 次", { p: '{' }, ['reviewer.json']],
  ['R14c', "全域檔 billing 為 'free' → CLI 0 次", { g: { billing: 'free' } }, ['billing']],
  ['R14d', "全域檔 reviewer 為不認得的 'foo' → CLI 0 次", { g: { reviewer: 'foo' } }, ['reviewer']],
  ['R14e', "全域檔內容為 '{' → 回傳文字含 reviewer.json", { g: '{' }, ['reviewer.json']],
  ['R14f', "全域檔 billing 為 'free' → 回報錯誤，文字指出 billing 鍵不合法", { g: { billing: 'free' } }, ['billing 不合法']],
  ['R14g', "全域檔 reviewer 為 'foo' → 回報錯誤，文字指出 reviewer 鍵不合法", { g: { reviewer: 'foo' } }, ['reviewer 不合法']],
  ['R14h', "專案檔 billing 為 'free' → 回報錯誤，文字指出 billing 鍵不合法", { p: { billing: 'free' } }, ['專案檔', 'billing 不合法']],
  ['R14i', "專案檔 reviewer 為 'foo' → 回報錯誤，文字指出 reviewer 鍵不合法", { p: { reviewer: 'foo' } }, ['專案檔', 'reviewer 不合法']],
  ['R14j', "專案檔 billing 為 'free' → CLI 0 次", { p: { billing: 'free' } }, ['billing']],
  ['R14k', "專案檔 reviewer 為 'foo' → CLI 0 次", { p: { reviewer: 'foo' } }, ['reviewer']],
  ['R14l', "專案檔內容為 '{' → 回報錯誤，文字含專案檔的完整路徑", { p: '{' }, [PROJECT_FILE]],
  ['R14m', "全域檔內容為 '{' → 回報錯誤，文字指出是全域檔", { g: '{' }, ['全域檔', GLOBAL_FILE]],
]
for (const [id, name, w, has] of bad) {
  test(`${id}：呼叫 run_reviewer，${name}`, async ($, on) => {
    const k = await setup($, on, w)
    const r = await run($)
    expect(k.spawns).toHaveLength(0)
    expect(r.startsWith('錯誤：')).toBe(true)
    for (const h of has) expect(r).toContain(h)
  })
}

test('R15m：執行 /reviewer grok api，有 XAI_API_KEY，再呼叫 run_reviewer → env 含 GROK_AUTH_PATH', async ($, on) => {
  const k = await setup($, on, { env: { XAI_API_KEY: 'k' } })
  const out: any = await $.command.run({ command: 'reviewer', args: 'grok api' })
  expect(out.text).toContain('已寫入')
  await run($)
  expect(only(k)[0]).toBe('grok')
  expect(k.spawns[0].env?.GROK_AUTH_PATH).toBeTruthy()
})

// ───────────────────────── R19：自訂 CLI ─────────────────────────

const cli = (c: Record<string, unknown>) => ({ custom: { mycli: { prompt: 'stdin', api_key_env: 'MY_KEY', ...c } }, reviewer: 'mycli' })

test('R19：全域檔 custom.mycli 有 sub、reviewer 為 mycli → 執行 custom.mycli.sub 的 argv', async ($, on) => {
  const k = await setup($, on, { g: { custom: MYCLI, reviewer: 'mycli' } })
  await run($)
  expect(stripEnv(only(k))).toEqual(['mycli', '-p', 'C'])
})
test('R19b：custom.mycli 只有 sub、billing 為 api → CLI 0 次', async ($, on) => {
  const k = await setup($, on, { g: { ...cli({ sub: ['mycli'] }), billing: 'api' }, env: { MY_KEY: 'k' } })
  noRun(k, await run($), '審查失敗：', '不支援 api')
})
test("R19c：custom 的 prompt 為 'stdin'、discussion、content 'C' → stdin 為 'C'", async ($, on) => {
  const k = await setup($, on, { g: cli({ sub: ['mycli'] }) })
  await run($)
  only(k)
  expect(k.spawns[0].input).toBe('C')
})
test("R19d：custom 的 prompt 為 'arg'、discussion、content 'C' → argv 的 '{prompt}' 換成 'C'", async ($, on) => {
  const k = await setup($, on, { g: cli({ prompt: 'arg', sub: ['mycli', '--q', '{prompt}'] }) })
  await run($)
  expect(stripEnv(only(k))).toEqual(['mycli', '--q', 'C'])
})
test("R19e：custom 的 prompt 為 'file'、discussion、content 'C' → '{prompt_file}' 檔內容為 'C'", async ($, on) => {
  const k = await setup($, on, { g: cli({ prompt: 'file', sub: ['mycli', '--f', '{prompt_file}'] }) })
  await run($)
  const a = stripEnv(only(k))
  expect(a.slice(0, 2)).toEqual(['mycli', '--f'])
  expect(a[2]).toMatch(/^\/tmp\/s1-2\//)
  expect(k.spawns[0].files[a[2]]).toBe('C')
})
const placeholders: [string, string, string[], Record<string, unknown>, string[]][] = [
  ['R19f', "argv ['x','--model','{model}']、model 'm1' → env 前置後為 x --model m1", ['x', '--model', '{model}'], { model: 'm1' }, ['x', '--model', 'm1']],
  ['R19g', "argv ['x','--model','{model}','y']、無 model → env 前置後為 x y", ['x', '--model', '{model}', 'y'], {}, ['x', 'y']],
  ['R19h', "argv ['x','run','{model}']、無 model → env 前置後為 x run", ['x', 'run', '{model}'], {}, ['x', 'run']],
  ['R19i', "argv ['x','--effort','{effort}','y']、無 effort → env 前置後為 x y", ['x', '--effort', '{effort}', 'y'], {}, ['x', 'y']],
]
for (const [id, name, sub, extra, want] of placeholders) {
  test(`R${id.slice(1)}：custom ${name}`, async ($, on) => {
    const k = await setup($, on, { g: { ...cli({ sub }), ...extra } })
    await run($)
    const a = only(k)
    expect(a.slice(0, 3)).toEqual(['env', '-u', 'MY_KEY'])
    expect(stripEnv(a)).toEqual(want)
  })
}
for (const [name, ids] of [
  ['codex', ['R19j', 'R19n']],
  ['grok', ['R19l', 'R19o']],
  ['gemini', ['R19m', 'R19p']],
] as const) {
  test(`${ids[0]}：全域檔 custom 含名稱 ${name} → CLI 0 次`, async ($, on) => {
    const k = await setup($, on, { g: { custom: { [name]: { sub: ['x'], prompt: 'stdin' } } } })
    noRun(k, await run($), '錯誤：', `custom.${name}`)
  })
  test(`${ids[1]}：全域檔 custom 含名稱 ${name} → 回報錯誤`, async ($, on) => {
    await setup($, on, { g: { custom: { [name]: { sub: ['x'], prompt: 'stdin' } } } })
    const r = await run($)
    expect(r.startsWith('錯誤：')).toBe(true)
    expect(r).toContain('不可與內建')
  })
}
const xs = { sub: ['x', 's'], api: ['x', 'a'] }
test("R19q：custom.mycli 有 sub ['x','s']、api ['x','a']，api、MY_KEY 有值 → 執行 x a", async ($, on) => {
  const k = await setup($, on, { g: { ...cli(xs), billing: 'api' }, env: { MY_KEY: 'k' } })
  await run($)
  expect(only(k)).toEqual(['x', 'a'])
})
test('R19r：custom.mycli 有 sub、api，api、MY_KEY 有值 → x s 執行 0 次', async ($, on) => {
  const k = await setup($, on, { g: { ...cli(xs), billing: 'api' }, env: { MY_KEY: 'k' } })
  await run($)
  expect(k.spawns).toHaveLength(1)
  expect(k.spawns.filter(s => stripEnv(s.argv).join(' ') === 'x s')).toHaveLength(0)
})
test("R19s：custom.mycli 有 sub、api，sub → env 前置後為 x s", async ($, on) => {
  const k = await setup($, on, { g: cli(xs) })
  await run($)
  expect(stripEnv(only(k))).toEqual(['x', 's'])
  expect(startsWith(argv0(k), ['env', '-u', 'MY_KEY'])).toBe(true)
})
test('R19t：custom.mycli 只有 sub、billing 為 api → run_reviewer 回報失敗', async ($, on) => {
  await setup($, on, { g: { ...cli({ sub: ['x'] }), billing: 'api' }, env: { MY_KEY: 'k' } })
  const r = await run($)
  expect(r.startsWith('審查失敗：')).toBe(true)
  expect(r).toContain('不支援 api')
})
test('R19u：custom.mycli 只有 api、billing 為 sub → CLI 0 次', async ($, on) => {
  const k = await setup($, on, { g: cli({ api: ['x', 'a'] }), env: { MY_KEY: 'k' } })
  noRun(k, await run($), '審查失敗：', '不支援 sub')
})
test('R19v：custom.mycli 只有 api、billing 為 sub → run_reviewer 回報失敗', async ($, on) => {
  await setup($, on, { g: cli({ api: ['x', 'a'] }), env: { MY_KEY: 'k' } })
  const r = await run($)
  expect(r.startsWith('審查失敗：')).toBe(true)
  expect(r).toContain('不支援 sub')
})

// ───────────────────────── R29–R31：檔位 ─────────────────────────

const withModel: [string, string, World, (k: Kit) => void][] = [
  [
    'R29', "全域檔 model 為 m1、TYPESAFE_API_KEY 有值 → fetch 0 次", { g: { model: 'm1' } },
    k => expect(adjacent(only(k), '-m', 'm1')).toBe(true),
  ],
  ['R29b', "全域檔 codex、model 為 m1 → argv 不含 model_reasoning_effort", { g: { reviewer: 'codex', model: 'm1' } }, k => {
    expect(adjacent(only(k), '-m', 'm1')).toBe(true)
    expect(argv0(k).join(' ')).not.toContain('model_reasoning_effort')
  }],
  ['R29c', "全域檔 grok、model 為 m1、TYPESAFE_API_KEY 有值 → argv 不含 --reasoning-effort", { g: { reviewer: 'grok', model: 'm1' } }, k => {
    expect(adjacent(only(k), '-m', 'm1')).toBe(true)
    expect(argv0(k)).not.toContain('--reasoning-effort')
  }],
  ['R29d', "全域檔 grok、model 為 m1、TYPESAFE_API_KEY 有值 → fetch 0 次", { g: { reviewer: 'grok', model: 'm1' } }, k => only(k)],
  ['R29e', "全域檔 gemini、model 為 m1、TYPESAFE_API_KEY 有值 → fetch 0 次", { g: { reviewer: 'gemini', model: 'm1' } }, k => expect(adjacent(only(k), '--model', 'm1')).toBe(true)],
  [
    'R29f', "mycli 有 tiers、model 為 m1、TYPESAFE_API_KEY 有值 → fetch 0 次",
    { g: { ...cli({ sub: ['x', '--model', '{model}'] }), model: 'm1', tiers: { mycli: { deep: { model: 'm9' } } } } },
    k => expect(stripEnv(only(k))).toEqual(['x', '--model', 'm1']),
  ],
  [
    'R29g', "mycli 有 tiers、model 為 m1 → argv 中含 {effort} 的元素已移除",
    { g: { ...cli({ sub: ['x', '--model', '{model}', '--effort', '{effort}'] }), model: 'm1', tiers: { mycli: { deep: { effort: 'high' } } } } },
    k => expect(stripEnv(only(k))).toEqual(['x', '--model', 'm1']),
  ],
  [
    'R29h', "全域檔 codex、專案檔 {model:'m2'}、TYPESAFE_API_KEY 有值 → fetch 0 次", { g: { reviewer: 'codex' }, p: { model: 'm2' } },
    k => expect(adjacent(only(k), '-m', 'm2')).toBe(true),
  ],
  ['R29i', "全域檔 codex、專案檔 {model:'m2'}、TYPESAFE_API_KEY 有值 → argv 不含 model_reasoning_effort", { g: { reviewer: 'codex' }, p: { model: 'm2' } }, k => {
    expect(adjacent(only(k), '-m', 'm2')).toBe(true)
    expect(argv0(k).join(' ')).not.toContain('model_reasoning_effort')
  }],
]
for (const [id, name, w, check] of withModel) {
  test(`${id}：${name}`, async ($, on) => {
    const k = await setup($, on, { ...w, env: KEY, ...jev(0.9) })
    await run($)
    expect(k.fetches).toHaveLength(0)
    check(k)
  })
}

const picks: [string, string, World, number, Record<string, unknown>, (a: string[]) => void][] = [
  ['R30', 'codex、無 model、Jev 回 0.5 → gpt-6.2-astra、high', {}, 0.5, {}, a => {
    expect(adjacent(a, '-m', 'gpt-6.2-astra')).toBe(true)
    expect(adjacent(a, '-c', 'model_reasoning_effort=high')).toBe(true)
  }],
  ['R30b', 'codex、無 model、Jev 回 0.49 → gpt-6.2-sol、medium', {}, 0.49, {}, a => {
    expect(adjacent(a, '-m', 'gpt-6.2-sol')).toBe(true)
    expect(adjacent(a, '-c', 'model_reasoning_effort=medium')).toBe(true)
  }],
  ['R30c', 'grok、無 model、Jev 回 0.9 → grok-4.7、xhigh', { g: { reviewer: 'grok' } }, 0.9, {}, a => {
    expect(adjacent(a, '-m', 'grok-4.7')).toBe(true)
    expect(adjacent(a, '--reasoning-effort', 'xhigh')).toBe(true)
  }],
  ['R30d', 'grok、無 model、Jev 回 0.1 → grok-4.7、medium', { g: { reviewer: 'grok' } }, 0.1, {}, a => {
    expect(adjacent(a, '-m', 'grok-4.7')).toBe(true)
    expect(adjacent(a, '--reasoning-effort', 'medium')).toBe(true)
  }],
  ['R30e', 'gemini、無 model、Jev 回 0.9 → gemini-4-carbon-high', { g: { reviewer: 'gemini' } }, 0.9, {}, a => expect(adjacent(a, '--model', 'gemini-4-carbon-high')).toBe(true)],
  ['R30f', 'gemini、無 model、Jev 回 0.1 → gemini-4-hydrogen-medium', { g: { reviewer: 'gemini' } }, 0.1, {}, a => expect(adjacent(a, '--model', 'gemini-4-hydrogen-medium')).toBe(true)],
  ["R30g", "全域檔 tiers.codex.deep.model 為 'm9'、Jev 回 0.9 → model 為 m9", { g: { tiers: { codex: { deep: { model: 'm9' } } } } }, 0.9, {}, a => {
    expect(adjacent(a, '-m', 'm9')).toBe(true)
    expect(adjacent(a, '-c', 'model_reasoning_effort=high')).toBe(true)
  }],
  ["R30i", "全域檔 tiers.codex.deep.effort 為 'low'、Jev 回 0.9 → effort 為 low", { g: { tiers: { codex: { deep: { effort: 'low' } } } } }, 0.9, {}, a => {
    expect(adjacent(a, '-m', 'gpt-6.2-astra')).toBe(true)
    expect(adjacent(a, '-c', 'model_reasoning_effort=low')).toBe(true)
  }],
  ['R30j', "全域檔 codex＋m1、專案檔僅 {reviewer:'grok'}、Jev 回 0.9 → grok-4.7、xhigh", { g: { reviewer: 'codex', model: 'm1' }, p: { reviewer: 'grok' } }, 0.9, {}, a => {
    expect(adjacent(a, '-m', 'grok-4.7')).toBe(true)
    expect(adjacent(a, '--reasoning-effort', 'xhigh')).toBe(true)
  }],
  ['R30k', "全域檔 tiers.mycli.deep.model 為 m9、Jev 回 0.9 → mycli 的 {model} 換成 m9", { g: { ...cli({ sub: ['x', '--model', '{model}'] }), tiers: { mycli: { deep: { model: 'm9' } } } } }, 0.9, {}, a => expect(stripEnv(a)).toEqual(['x', '--model', 'm9'])],
  ['R30l', "全域檔 tiers.mycli.deep.effort 為 high、Jev 回 0.9 → mycli 的 {effort} 換成 high", { g: { ...cli({ sub: ['x', '--effort', '{effort}'] }), tiers: { mycli: { deep: { effort: 'high' } } } } }, 0.9, {}, a => expect(stripEnv(a)).toEqual(['x', '--effort', 'high'])],
  ['R30m', "全域檔 tiers.mycli.fast.model 為 m8、Jev 回 0.1 → mycli 的 {model} 換成 m8", { g: { ...cli({ sub: ['x', '--model', '{model}'] }), tiers: { mycli: { fast: { model: 'm8' } } } } }, 0.1, {}, a => expect(stripEnv(a)).toEqual(['x', '--model', 'm8'])],
  ['R30n', 'kind 為 discussion、codex、無 model、Jev 回 0.9 → gpt-6.2-astra、high', {}, 0.9, { kind: 'discussion' }, a => {
    expect(adjacent(a, '-m', 'gpt-6.2-astra')).toBe(true)
    expect(adjacent(a, '-c', 'model_reasoning_effort=high')).toBe(true)
  }],
  ['R30o', 'kind 為 code_review、codex、無 model、Jev 回 0.9 → gpt-6.2-astra、high', {}, 0.9, { kind: 'code_review' }, a => {
    expect(adjacent(a, '-m', 'gpt-6.2-astra')).toBe(true)
    expect(adjacent(a, '-c', 'model_reasoning_effort=high')).toBe(true)
  }],
  ["R30p", "全域檔 tiers.grok.deep.model 為 m9、Jev 回 0.9、grok → model 為 m9", { g: { reviewer: 'grok', tiers: { grok: { deep: { model: 'm9' } } } } }, 0.9, {}, a => expect(adjacent(a, '-m', 'm9')).toBe(true)],
  ["R30q", "全域檔 tiers.gemini.fast.model 為 m8、Jev 回 0.1、gemini → model 為 m8", { g: { reviewer: 'gemini', tiers: { gemini: { fast: { model: 'm8' } } } } }, 0.1, {}, a => expect(adjacent(a, '--model', 'm8')).toBe(true)],
]
for (const [id, name, w, v, input, check] of picks) {
  test(`${id}：${name}`, async ($, on) => {
    const k = await setup($, on, { ...w, env: KEY, ...jev(v) })
    await run($, input)
    expect(k.fetches).toHaveLength(1)
    check(only(k))
  })
}
test('R30h：自訂 CLI 沒有 tiers、無 model、TYPESAFE_API_KEY 有值 → fetch 0 次', async ($, on) => {
  const k = await setup($, on, { g: cli({ sub: ['x', '--model', '{model}', 'y'] }), env: KEY, ...jev(0.9) })
  await run($)
  expect(k.fetches).toHaveLength(0)
  expect(stripEnv(only(k))).toEqual(['x', 'y'])
})

// R31：Jev 缺席時不帶 model／effort
const noTier: [string, string, World, (a: string[]) => void, boolean?][] = [
  ['R31', '無 TYPESAFE_API_KEY、codex → argv 不含 -m、-c', { env: {} }, a => {
    expect(a).not.toContain('-m')
    expect(a).not.toContain('-c')
  }],
  ['R31b', 'Jev 超過 3 秒未回應、codex → argv 不含 -m、-c', { fetch: () => new Promise<never>(() => {}) }, a => {
    expect(a).not.toContain('-m')
    expect(a).not.toContain('-c')
  }, true],
  ['R31c', 'Jev 回 HTTP 500、codex → argv 不含 -m、-c', { fetch: () => ({ status: 500, text: 'x' }) }, a => {
    expect(a).not.toContain('-m')
    expect(a).not.toContain('-c')
  }],
  ['R31d', "Jev 回 '{}'、codex → argv 不含 -m、-c", { fetch: () => ({ status: 200, text: '{}' }) }, a => {
    expect(a).not.toContain('-m')
    expect(a).not.toContain('-c')
  }],
  ['R31e', 'Jev 回 HTTP 500、grok → argv 不含 -m、--reasoning-effort', { g: { reviewer: 'grok' }, fetch: () => ({ status: 500, text: 'x' }) }, a => {
    expect(a).not.toContain('-m')
    expect(a).not.toContain('--reasoning-effort')
  }],
  ['R31f', 'Jev 回 HTTP 500、gemini → argv 不含 --model', { g: { reviewer: 'gemini' }, fetch: () => ({ status: 500, text: 'x' }) }, a => expect(a).not.toContain('--model')],
  [
    'R31g', '全域檔有 tiers.mycli、Jev 回 HTTP 500 → mycli argv 中含 {model}、{effort} 的元素已移除',
    { g: { ...cli({ sub: ['x', '--model', '{model}', '--effort', '{effort}', 'y'] }), tiers: { mycli: { deep: { model: 'm9' } } } }, fetch: () => ({ status: 500, text: 'x' }) },
    a => expect(stripEnv(a)).toEqual(['x', 'y']),
  ],
]
for (const [id, name, w, check, hang] of noTier) {
  test(`${id}：${name}`, async ($, on) => {
    const k = await setup($, on, { env: id === 'R31' ? {} : KEY, ...w })
    const p = run($)
    if (hang) {
      for (let i = 0; i < 200 && k.fetches.length === 0; i++) await new Promise(r => setTimeout(r, 10))
      expect(k.fetches).toHaveLength(1)
      await k.clock.advance(3000)
    }
    await p
    if (id === 'R31') expect(k.fetches).toHaveLength(0)
    else expect(k.fetches).toHaveLength(1)
    check(only(k))
  })
}

// ───────────────────────── R32：送給 Jev 的內容 ─────────────────────────

const body = (k: Kit) => JSON.parse(k.fetches[0].init.body)
const sends: [string, string, Record<string, unknown>, (b: any, raw: string) => void][] = [
  ['R32', "content 為 'SECRET_BODY'、TYPESAFE_API_KEY 有值 → fetch 的 body 不含 'SECRET_BODY'", { content: 'SECRET_BODY' }, (_b, raw) => expect(raw).not.toContain('SECRET_BODY')],
  ['R32f', 'kind 為 discussion、未帶 item_count → fetch body 的條目數為 0', { kind: 'discussion' }, b => expect(b.state.item_count).toBe(0)],
  ['R32g', 'kind 為 code_review、未帶 item_count → fetch body 的條目數為 0', { kind: 'code_review' }, b => expect(b.state.item_count).toBe(0)],
  ['R32h', '首次 cold_read 帶 item_count 7 → fetch body 的條目數為 7', { kind: 'cold_read', spec_id: SPEC_ID, item_count: 7 }, b => expect(b.state.item_count).toBe(7)],
  ['R32i', "purpose 為 'P1'、TYPESAFE_API_KEY 有值 → fetch body 的目的為 'P1'", { purpose: 'P1' }, b => expect(b.state.purpose).toBe('P1')],
  ['R32j', "kind 為 discussion、content 為 'abcde' → fetch body 的內容長度為 5", { kind: 'discussion', content: 'abcde' }, b => expect(b.state.content_length).toBe(5)],
  ['R32k', 'kind 為 code_review → fetch body 的任務類型為 code_review', { kind: 'code_review' }, b => expect(b.state.kind).toBe('code_review')],
  ['R32l', 'kind 為 discussion → fetch body 的任務類型為 discussion', { kind: 'discussion' }, b => expect(b.state.kind).toBe('discussion')],
  ['R32m', '首次 cold_read → fetch body 的任務類型為 cold_read', { kind: 'cold_read', spec_id: SPEC_ID, item_count: 1 }, b => expect(b.state.kind).toBe('cold_read')],
]
for (const [id, name, input, check] of sends) {
  test(`${id}：${name}`, async ($, on) => {
    const k = await setup($, on, { env: KEY, ...jev(0.9) })
    await run($, input)
    expect(k.fetches).toHaveLength(1)
    check(body(k), k.fetches[0].init.body)
  })
}

const OK_AGENT = { result: { agentId: 'a', content: [], totalToolUseCount: 0, totalDurationMs: 0, totalTokens: 0 } } as never
test('R32e：TYPESAFE_API_KEY 有值、Agent hook 收到 general-purpose 呼叫 → fetch 0 次', async ($, on) => {
  mock.env(on, { TYPESAFE_API_KEY: 'secret' })
  let fetches = 0
  let reached = 0
  on('http.fetch', () => {
    fetches++
    return { value: { status: 200, ok: true, headers: {}, text: '{}' } } as never
  })
  on('tool.call', () => {
    reached++
    return OK_AGENT
  })
  await $.tool.call({ tool: 'Agent', description: 'd', prompt: 'p', subagent_type: 'general-purpose' })
  expect(reached).toBe(1) // 呼叫確實通過 Agent hook 抵達下游
  expect(fetches).toBe(0)
})
