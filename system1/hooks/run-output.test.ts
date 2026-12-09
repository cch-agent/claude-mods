// run_reviewer 的結果：成功／失敗判定、輸出格式、30 分鐘逾時、hook 預算、各種 key 的遮蔽。
import { test, expect } from 'claude-code/testing'

import { SPEC_ID, run, setup, type Kit, type Reply, type World } from './testkit'

const COLD = { kind: 'cold_read', spec_id: SPEC_ID, item_count: 1 }
const grok = { reviewer: 'grok' }
const success = (r: string) => expect(r.startsWith('審查者：')).toBe(true)
const failure = (r: string) => expect(r.startsWith('審查失敗：')).toBe(true)
const wait = async (k: Kit) => {
  for (let i = 0; i < 300 && k.spawns.length === 0; i++) await new Promise(r => setTimeout(r, 10))
  expect(k.spawns).toHaveLength(1)
}

// ───────────────────────── R33：成功回傳的內容 ─────────────────────────

test("R33：grok＋sub＋m1 成功、stdout 為 'B' → 回傳含 grok、sub、m1、B", async ($, on) => {
  await setup($, on, { g: { ...grok, billing: 'sub', model: 'm1' }, reply: { stdout: 'B' } })
  const r = await run($)
  expect(r).toContain('審查者：grok')
  expect(r).toContain('計費方式：sub')
  expect(r).toContain('model：m1')
  expect(r.endsWith('\n\nB')).toBe(true)
})
test("R33h：grok＋api＋m1 成功、stdout 為 'B' → 回傳含 grok、api、m1、B", async ($, on) => {
  await setup($, on, { g: { ...grok, billing: 'api', model: 'm1' }, env: { XAI_API_KEY: 'k' }, reply: { stdout: 'B' } })
  const r = await run($)
  expect(r).toContain('審查者：grok')
  expect(r).toContain('計費方式：api')
  expect(r).toContain('model：m1')
  expect(r.endsWith('\n\nB')).toBe(true)
})
test("R33b：grok 退出碼 1、stderr 為 'quota exceeded' → 回傳含 'quota exceeded'", async ($, on) => {
  await setup($, on, { g: grok, reply: { code: 1, stderr: 'quota exceeded' } })
  const r = await run($)
  failure(r)
  expect(r).toContain('退出碼 1')
  expect(r).toContain('quota exceeded')
})
test('applied：成功回傳的 model、effort 是實際帶進 argv 的值', async ($, on) => {
  await setup($, on, { g: { ...grok, model: 'm1' }, reply: { stdout: 'B' } })
  const r = await run($)
  expect(r).toContain('model：m1')
  expect(r).not.toContain('effort：') // 沒帶 effort 就不標
})

// ───────────────────────── R33c–R33e：30 分鐘逾時 ─────────────────────────

test('R33c：grok 審查執行滿 30 分鐘仍未結束 → run_reviewer 回報失敗', async ($, on) => {
  const k = await setup($, on, { g: grok, reply: { hang: true } })
  const p = run($)
  await wait(k)
  await k.clock.advance(30 * 60e3)
  const r = await p
  failure(r)
  expect(r).toContain('逾時 30 分鐘')
})
test('R33d：grok 審查執行滿 30 分鐘仍未結束 → $.process.spawn 的子程序被結束', async ($, on) => {
  const k = await setup($, on, { g: grok, reply: { hang: true } })
  const p = run($)
  await wait(k)
  expect(k.spawnAborted[0]).toBe(false) // 逾時之前子程序還活著
  await k.clock.advance(30 * 60e3)
  await p
  expect(k.spawnAborted[0]).toBe(true)
  expect(k.removed).toEqual(['/tmp/s1-1', '/tmp/s1-2']) // 暫存目錄也清掉
})
test("R33e：grok 審查在第 29 分鐘以退出碼 0、輸出 'B' 結束 → run_reviewer 回報成功", async ($, on) => {
  const k = await setup($, on, { g: grok, reply: { chunks: [{ stream: 'stdout', text: 'B', delayMs: 300 }] } })
  const p = run($)
  await wait(k)
  await k.clock.advance(29 * 60e3)
  const r = await p
  success(r)
  expect(r.endsWith('\n\nB')).toBe(true)
  expect(k.spawnAborted[0]).toBe(false)
})
test('R33f：審查者輸出分四片、每片真實等 4 秒（總長 16 秒＞hook 的 10 秒預算）仍成功回傳', { timeoutMs: 30000 }, async ($, on) => {
  const chunks = ['1', '2', '3', '4'].map(text => ({ stream: 'stdout' as const, text, delayMs: 4000 }))
  await setup($, on, { g: grok, reply: { chunks } })
  const r = await run($)
  success(r)
  expect(r.endsWith('\n\n1234')).toBe(true)
})

// ───────────────────────── 防閒置睡眠：審查期間以獨立的 caffeinate -i 程序擋住 ─────────────────────────

test('caffeinate：審查執行期間有 caffeinate -i 程序、成功結束後被停止，審查者 argv 不被包裝', async ($, on) => {
  const k = await setup($, on, { g: grok, reply: { chunks: [{ stream: 'stdout', text: 'B', delayMs: 300 }] } })
  const p = run($)
  await wait(k)
  expect(k.caffeinates).toHaveLength(1)
  expect(k.caffeinates[0].argv).toEqual(['caffeinate', '-i', '-t', '1800'])
  expect(k.caffeinates[0].cwd).toBe('/')
  expect(k.caffeinates[0].stopped).toBe(false)
  expect(k.spawns[0].argv).not.toContain('caffeinate')
  success(await p)
  expect(k.caffeinates[0].stopped).toBe(true)
})
test('caffeinate：審查失敗（退出碼 1）後 caffeinate 被停止', async ($, on) => {
  const k = await setup($, on, { g: grok, reply: { code: 1 } })
  failure(await run($))
  expect(k.caffeinates).toHaveLength(1)
  expect(k.caffeinates[0].stopped).toBe(true)
})
test('caffeinate：逾時 30 分鐘後 caffeinate 被停止', async ($, on) => {
  const k = await setup($, on, { g: grok, reply: { hang: true } })
  const p = run($)
  await wait(k)
  expect(k.caffeinates[0].stopped).toBe(false)
  await k.clock.advance(30 * 60e3)
  failure(await p)
  expect(k.caffeinates[0].stopped).toBe(true)
})
test('caffeinate：spawn caffeinate 丟錯（非 macOS）→ 審查照常成功', async ($, on) => {
  const k = await setup($, on, { g: grok, reply: { stdout: 'B' }, caffeinateFail: true })
  const r = await run($)
  success(r)
  expect(r.endsWith('\n\nB')).toBe(true)
  expect(k.caffeinates).toHaveLength(0)
})

// ───────────────────────── R20：暫存目錄 ─────────────────────────

test('R20：cwd 是新建的空暫存目錄，prompt 檔在另一個 io 目錄；暫存目錄落在專案之下 → 不執行', async ($, on) => {
  const k = await setup($, on, { g: grok })
  await run($)
  expect(k.spawns[0].cwd).toBe('/tmp/s1-1')
  expect(Object.keys(k.spawns[0].files).filter(f => f.startsWith('/tmp/s1-1/'))).toEqual([])
  expect(k.spawns[0].argv).toContain('/tmp/s1-2/prompt.md')
})
test('R20：暫存目錄位於 git root 之下 → 失敗、不執行、仍清理', async ($, on) => {
  const k = await setup($, on, { g: grok, tmpBase: '/repo/.tmp' })
  const r = await run($)
  failure(r)
  expect(r).toContain('專案目錄之下')
  expect(k.spawns).toHaveLength(0)
  expect(k.removed).toEqual(['/repo/.tmp/s1-1', '/repo/.tmp/s1-2'])
})

// ───────────────────────── R34：成功判定 ─────────────────────────

const judged: { id: string; name: string; input: Record<string, unknown>; w: World; ok: boolean }[] = [
  { id: 'R34', name: "kind 為 discussion、退出碼 1、輸出 'B' → 回報失敗", input: {}, w: { reply: { code: 1, out: 'B' } }, ok: false },
  { id: 'R34b', name: 'kind 為 discussion、退出碼 0、輸出空白 → 回報失敗', input: {}, w: { reply: { out: ' \n ' } }, ok: false },
  { id: 'R34c', name: "kind 為 cold_read、退出碼 0、輸出 'B' 而無結論 → 回報失敗", input: COLD, w: { reply: { out: 'B' } }, ok: false },
  { id: 'R34d', name: '最後一個非空行為「結論：同意」→ 回報成功', input: COLD, w: { reply: { out: 'B\n結論：同意\n\n' } }, ok: true },
  { id: 'R34e', name: '最後一個非空行為「結論：仍有意見」→ 回報成功', input: COLD, w: { reply: { out: 'B\n結論：仍有意見' } }, ok: true },
  { id: 'R34f', name: "kind 為 discussion、退出碼 0、輸出 'B' 而無結論 → 回報成功", input: { kind: 'discussion' }, w: { reply: { out: 'B' } }, ok: true },
  { id: 'R34g', name: "kind 為 code_review、退出碼 0、輸出 'B' 而無結論 → 回報成功", input: { kind: 'code_review' }, w: { reply: { out: 'B' } }, ok: true },
  { id: 'R34r', name: 'codex、cold_read、-o 末行「結論：同意」、stdout 空 → 回報成功', input: COLD, w: { reply: { out: 'x\n結論：同意', stdout: '' } }, ok: true },
  { id: 'R34s', name: "codex、cold_read、-o 為 'A'、stdout 末行「結論：同意」→ 回報失敗", input: COLD, w: { reply: { out: 'A', stdout: 'x\n結論：同意' } }, ok: false },
  { id: 'R34t', name: "codex、discussion、-o 為 'A'、stdout 空 → 回報成功", input: {}, w: { reply: { out: 'A', stdout: '' } }, ok: true },
  { id: 'R34u', name: "codex、discussion、-o 空、stdout 為 'B' → 回報失敗", input: {}, w: { reply: { out: '', stdout: 'B' } }, ok: false },
  { id: 'R34y', name: '退出碼 1、末行「結論：同意」→ 回報失敗', input: COLD, w: { reply: { code: 1, out: 'x\n結論：同意' } }, ok: false },
  { id: 'R34z', name: "退出碼 0、「結論：同意」之後另有非空行 'x' → 回報失敗", input: COLD, w: { reply: { out: '結論：同意\nx' } }, ok: false },
]
for (const c of judged) {
  test(`${c.id}：${c.name}`, async ($, on) => {
    const k = await setup($, on, c.w)
    const r = await run($, c.input)
    expect(k.spawns).toHaveLength(1) // 確實執行過，判定才有意義
    if (c.ok) success(r)
    else failure(r)
  })
}

// ───────────────────────── R58：遮蔽所有 key 變數（含非當前計費用到的） ─────────────────────────

type Leak = { id: string; name: string; w: World; secret: string; where: 'stdout' | 'stderr' | 'out' }
const MY = { custom: { mycli: { sub: ['x', 's'], prompt: 'stdin', api_key_env: 'MY_KEY' } } }
const leaks: Leak[] = [
  { id: 'R58', name: "OPENAI_API_KEY 為 's2'、codex＋api 失敗時 stderr 含 's2'", w: { g: { billing: 'api' }, env: { CODEX_API_KEY: 'k1', OPENAI_API_KEY: 's2' } }, secret: 's2', where: 'stderr' },
  { id: 'R58b', name: "OPENAI_API_KEY 為 's2'、codex＋api 失敗時 stdout 含 's2'", w: { g: { billing: 'api' }, env: { CODEX_API_KEY: 'k1', OPENAI_API_KEY: 's2' } }, secret: 's2', where: 'stdout' },
  { id: 'R58c', name: "OPENAI_API_KEY 為 's2'、codex＋api 失敗時 -o 檔含 's2'", w: { g: { billing: 'api' }, env: { CODEX_API_KEY: 'k1', OPENAI_API_KEY: 's2' } }, secret: 's2', where: 'out' },
  { id: 'R58d', name: "GROK_CODE_XAI_API_KEY 為 's4'、grok＋api 失敗時 stderr 含 's4'", w: { g: { ...grok, billing: 'api' }, env: { XAI_API_KEY: 'k1', GROK_CODE_XAI_API_KEY: 's4' } }, secret: 's4', where: 'stderr' },
  { id: 'R58e', name: "GROK_CODE_XAI_API_KEY 為 's4'、grok＋api 失敗時 stdout 含 's4'", w: { g: { ...grok, billing: 'api' }, env: { XAI_API_KEY: 'k1', GROK_CODE_XAI_API_KEY: 's4' } }, secret: 's4', where: 'stdout' },
  { id: 'R58f', name: "CODEX_API_KEY 為 's1'、grok＋sub 失敗時 stderr 含 's1'", w: { g: grok, env: { CODEX_API_KEY: 's1' } }, secret: 's1', where: 'stderr' },
  { id: 'R58g', name: "XAI_API_KEY 為 's5'、codex＋sub 失敗時 -o 檔含 's5'", w: { env: { XAI_API_KEY: 's5' } }, secret: 's5', where: 'out' },
  { id: 'R58h', name: "GEMINI_API_KEY 為 's3'、codex＋sub 失敗時 stdout 含 's3'", w: { env: { GEMINI_API_KEY: 's3' } }, secret: 's3', where: 'stdout' },
  { id: 'R58i', name: "custom.mycli 的 MY_KEY 為 's6'、codex＋sub 失敗時 stderr 含 's6'", w: { g: { ...MY, reviewer: 'codex' }, env: { MY_KEY: 's6' } }, secret: 's6', where: 'stderr' },
  { id: 'R58j', name: "OPENAI_API_KEY 為 's2'、mycli＋sub 失敗時 stderr 含 's2'", w: { g: { ...MY, reviewer: 'mycli' }, env: { OPENAI_API_KEY: 's2' } }, secret: 's2', where: 'stderr' },
]
for (const c of leaks) {
  test(`${c.id}：${c.name} → 回傳不含 '${c.secret}'`, async ($, on) => {
    const reply: Reply = { code: 1, out: '', [c.where]: `boom ${c.secret} end` }
    await setup($, on, { ...c.w, reply })
    const r = await run($)
    failure(r)
    expect(r).toContain('boom *** end')
    expect(r).not.toContain(c.secret)
  })
}
test("R58k：所有 key 變數為空字串、grok＋sub 失敗時 stderr 為 'quota' → 回傳含 'quota'", async ($, on) => {
  const env = { CODEX_API_KEY: '', OPENAI_API_KEY: '', XAI_API_KEY: '', GROK_CODE_XAI_API_KEY: '', GEMINI_API_KEY: '', MY_KEY: '' }
  await setup($, on, { g: { ...MY, reviewer: 'grok' }, env, reply: { code: 1, stderr: 'quota' } })
  const r = await run($)
  failure(r)
  expect(r).toContain('quota')
  expect(r).not.toContain('***') // 空值不得被當成要遮蔽的字串
})
