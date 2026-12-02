import { test, expect, mock } from 'claude-code/testing'

const OK_AGENT = { result: { agentId: 'a', content: [], totalToolUseCount: 0, totalDurationMs: 0, totalTokens: 0 } } as never

test('Agent hook：一般 agent 的 model 原樣傳下游', async ($, on) => {
  let reached: any
  on('tool.call', (_: unknown, e: any) => { reached = e; return OK_AGENT })
  await $.tool.call({ tool: 'Agent', description: 'd', prompt: 'p', subagent_type: 'general-purpose', model: 'haiku' })
  expect(reached.model).toBe('haiku')
})

test('Agent hook：設了 TYPESAFE_API_KEY 也不呼叫 fetch', async ($, on) => {
  mock.env(on, { TYPESAFE_API_KEY: 'secret' })
  let fetches = 0
  on('http.fetch', () => { fetches++; return { value: { status: 200, ok: true, headers: {}, text: '{}' } } as never })
  on('tool.call', () => OK_AGENT)
  await $.tool.call({ tool: 'Agent', description: 'd', prompt: 'p', subagent_type: 'general-purpose' })
  expect(fetches).toBe(0)
})

// ───────────────────────── 第 2 階段：規格檔 ─────────────────────────

const ROOT = '/repo'
const SUBMIT = 'mcp__system1__submit_plan'
const CONFIRM = 'mcp__system1__confirm_plan'
const SPECS = `${ROOT}/context/specs`

type World = {
  files: Map<string, string>
  writes: string[]
  asked: string[]
  registered: { tools: any[]; agents: any[]; commands: any[] }
  clock: ReturnType<typeof mock.clock>
}
type WorldOpts = {
  answer?: string | 'reject'
  git?: boolean
  files?: Record<string, string>
  onAsk?: (w: World) => void | Promise<void>
  onGit?: (w: World) => void
  failTool?: string
  failWrite?: (path: string) => boolean
}

/** 在 `on` 之下搭一個記憶體內的世界：fs、git、AskUserQuestion、註冊。 */
function world(on: any, o: WorldOpts = {}): World {
  const w: World = {
    files: new Map(Object.entries(o.files ?? {})),
    writes: [],
    asked: [],
    registered: { tools: [], agents: [], commands: [] },
    clock: mock.clock(on),
  }
  const isDir = (p: string) => [...w.files.keys()].some(f => f.startsWith(p + '/')) || p === ROOT
  on('process.run', (_: unknown, e: any) => {
    if (o.git === false) throw new Error('no git')
    const a = e.argv.join(' ')
    if (a === 'git rev-parse --show-toplevel') return { value: { exitCode: 0, stdout: ROOT + '\n', stderr: '' } } as never
    if (a === 'git rev-parse HEAD') o.onGit?.(w)
    if (a === 'git rev-parse HEAD') return { value: { exitCode: 0, stdout: 'abc123\n', stderr: '' } } as never
    return { value: { exitCode: 1, stdout: '', stderr: '' } } as never
  })
  on('session.cwd', () => ({ value: ROOT }) as never)
  on('fs.read', (_: unknown, e: any) => {
    const t = w.files.get(e.path)
    if (t === undefined) throw new Error('ENOENT')
    return { value: t } as never
  })
  on('fs.write', (_: unknown, e: any) => {
    if (o.failWrite?.(e.path)) throw new Error('EIO')
    w.files.set(e.path, e.text)
    w.writes.push(e.path)
    return { value: undefined } as never
  })
  on('fs.list', (_: unknown, e: any) => {
    const names = [...w.files.keys()].filter(f => f.startsWith(e.path + '/') && !f.slice(e.path.length + 1).includes('/'))
    return { value: names.map(f => ({ name: f.slice(e.path.length + 1), kind: 'file', size: 1, mtimeMs: 0, isLink: false })) } as never
  })
  on('fs.stat', (_: unknown, e: any) => {
    const p: string = e.path
    if (w.files.has(p)) return { value: { kind: 'file', size: 1, mtimeMs: 0, isLink: false, realPath: p } } as never
    if (isDir(p)) return { value: { kind: 'dir', size: 0, mtimeMs: 0, isLink: false, realPath: p } } as never
    throw new Error('ENOENT')
  })
  on('tool.call', { tool: 'AskUserQuestion' }, async (_: unknown, e: any) => {
    w.asked.push(e.questions[0].question)
    await o.onAsk?.(w)
    if (o.answer === 'reject') throw new Error('no one to ask')
    return { result: { questions: e.questions, answers: { [e.questions[0].question]: o.answer ?? '確認' } } } as never
  })
  on('tool.register', (_: unknown, e: any) => { if (e.name === o.failTool) throw new Error('boom'); w.registered.tools.push(e); return { value: { tool: `mcp__system1__${e.name}` } } as never })
  on('command.register', (_: unknown, e: any) => { w.registered.commands.push(e); return { value: undefined } as never })
  on('agent.register', (_: unknown, e: any) => { w.registered.agents.push(e); return { value: { agent: `system1:${e.name}` } } as never })
  return w
}

const REQS = [
  { id: 'R1', text: '空輸入時 extract() 回傳空陣列', verify_by: 'test' },
  { id: 'R2', text: 'extract.ts 之外的檔案不被修改', verify_by: 'diff' },
]
const plan = (o: Record<string, unknown> = {}) => ({
  tool: SUBMIT,
  slug: 'extract-empty',
  intent: '修正空輸入',
  requirements: REQS,
  out_of_scope: [],
  ...o,
})
const textOf = (r: any): string => (typeof r.result === 'string' ? r.result : (r.text ?? JSON.stringify(r.result)))
const readJson = (w: World, p: string) => JSON.parse(w.files.get(p)!)
const specPath = (w: World) => w.writes.find(p => p.startsWith(SPECS + '/'))!

test('session.start 註冊 submit_plan、confirm_plan、record_cold_read 與 planner（R26）', async ($, on) => {
  const w = world(on)
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: ROOT } as any)
  const names = w.registered.tools.map(t => t.name)
  expect(names).toEqual(['submit_plan', 'confirm_plan', 'record_cold_read', 'run_reviewer'])
  expect(w.registered.tools[0].isDeferred).toBe(false)
  const planner = w.registered.agents[0]
  expect(planner.name).toBe('planner')
  expect(planner.model).toBe('opus')
  expect(planner.tools).toEqual(['Read', 'Bash', SUBMIT])
  expect(planner.maxTurns).toBe(40)
  expect(planner.prompt.length).toBeGreaterThan(100)
})

test('submit_plan 正常：寫檔、status draft、沒有 layer3', async ($, on) => {
  const w = world(on)
  const r = await $.tool.call(plan() as any)
  expect(w.writes.length).toBe(1)
  const spec = readJson(w, specPath(w))
  expect(spec.schema).toBe(1)
  expect(spec.status).toBe('draft')
  expect(spec.confirmed_at).toBe(undefined)
  expect(spec.id).toMatch(/^\d{8}-\d{4}-extract-empty$/)
  expect(spec.checks.round).toBe(1)
  expect(spec.checks.revision).toBe(1)
  expect(spec.checks.agent).toBe('main')
  expect(spec.checks.layer3).toBe(undefined)
  expect(textOf(r)).toContain(spec.id)
})

test('submit_plan 送出 31 條合法條目：全數寫入', async ($, on) => {
  const w = world(on)
  const reqs = Array.from({ length: 31 }, (_, i) => ({ id: `R${i + 1}`, text: `條目 ${i + 1}`, verify_by: 'test' }))
  await $.tool.call(plan({ requirements: reqs }) as any)
  expect(readJson(w, specPath(w)).requirements.length).toBe(31)
})

test('submit_plan：R1 text 為 81 個 x → layer2.R1 為 long:81', async ($, on) => {
  const w = world(on)
  await $.tool.call(plan({ requirements: [{ id: 'R1', text: 'x'.repeat(81), verify_by: 'test' }] }) as any)
  expect(readJson(w, specPath(w)).checks.layer2.R1).toEqual(['long:81'])
})

test('submit_plan 重送：checks.cold_read 帶過', async ($, on) => {
  const w = world(on)
  await $.tool.call(plan() as any)
  const p = specPath(w)
  const s = readJson(w, p)
  s.checks.cold_read = ['c1']
  w.files.set(p, JSON.stringify(s))
  await $.tool.call(plan({ spec_id: s.id }) as any)
  expect(readJson(w, p).checks.cold_read).toContain('c1')
})

test('submit_plan 舊檔 verify_by jev 送入視為 diff', async ($, on) => {
  const w = world(on)
  await $.tool.call(plan({ requirements: [{ id: 'R1', text: 'a', verify_by: 'jev' }] }) as any)
  expect(readJson(w, specPath(w)).requirements[0].verify_by).toBe('diff')
})

test('submit_plan schema 錯誤：不寫檔、回錯誤', async ($, on) => {
  const w = world(on)
  const r = await $.tool.call(plan({ requirements: [] }) as any)
  expect(w.writes.length).toBe(0)
  expect(textOf(r)).toContain('requirements')
})

test('submit_plan 忽略呼叫者傳入的 status／checks／confirmed_at／base_commit', async ($, on) => {
  const w = world(on)
  await $.tool.call(
    plan({
      status: 'confirmed',
      confirmed_at: '2026-01-01T00:00:00Z',
      base_commit: 'evil',
      checks: { round: 9, revision: 9, agent: 'x', layer2: {} },
    }) as any,
  )
  const spec = readJson(w, specPath(w))
  expect(spec.status).toBe('draft')
  expect(spec.confirmed_at).toBe(undefined)
  expect(spec.base_commit).toBe(undefined)
  expect(spec.checks.round).toBe(1)
  expect(spec.checks.agent).toBe('main')
})

test('submit_plan 輪數：同 agent 連送不設上限，第 4 次仍寫檔、intent 為最新值', async ($, on) => {
  const w = world(on)
  await $.tool.call(plan() as any)
  const p = specPath(w)
  const id = readJson(w, p).id
  for (let i = 2; i <= 3; i++) {
    await $.tool.call({ ...plan({ spec_id: id }), agentId: 'a1' } as any)
    expect(readJson(w, p).checks.round).toBe(i - 1)
  }
  const r4 = await $.tool.call({ ...plan({ spec_id: id, intent: '第四次' }), agentId: 'a1' } as any)
  expect(readJson(w, p).intent).toBe('第四次')
  expect(readJson(w, p).checks.round).toBe(3)
  expect(textOf(r4)).not.toContain('拒絕')
})

test('submit_plan 換 agent：revision+1、round 重算；回應不含「不再提問」', async ($, on) => {
  const w = world(on)
  await $.tool.call(plan() as any)
  const p = specPath(w)
  const id = readJson(w, p).id
  await $.tool.call({ ...plan({ spec_id: id }), agentId: 'a1' } as any)
  let c = readJson(w, p).checks
  expect([c.revision, c.round, c.agent]).toEqual([2, 1, 'a1'])
  const r = await $.tool.call({ ...plan({ spec_id: id }), agentId: 'a2' } as any)
  c = readJson(w, p).checks
  expect([c.revision, c.round]).toEqual([3, 1])
  expect(textOf(r)).not.toContain('不再提問')
})

test('submit_plan：既有 revision 3，新 agent 呼叫 → 回應不含「不再提問」', async ($, on) => {
  const w = world(on)
  await $.tool.call(plan() as any)
  const p = specPath(w)
  const s = readJson(w, p)
  s.checks.revision = 3
  w.files.set(p, JSON.stringify(s))
  const r = await $.tool.call({ ...plan({ spec_id: s.id }), agentId: 'new' } as any)
  expect(textOf(r)).not.toContain('不再提問')
  expect(readJson(w, p).checks.revision).toBe(4)
})

test('submit_plan 帶不存在的 spec_id：不寫檔', async ($, on) => {
  const w = world(on)
  const r = await $.tool.call(plan({ spec_id: 'nope-1' }) as any)
  expect(w.writes.length).toBe(0)
  expect(textOf(r)).toContain('找不到')
})

const oldSpec = (id: string) =>
  JSON.stringify({ schema: 1, id, status: 'confirmed', confirmed_at: '2026-01-01T00:00:00.000Z', requirements: [], checks: {} })
const lastSpecPath = (w: World) => w.writes.filter(p => p.startsWith(SPECS + '/')).at(-1)!

test('confirm_plan 確認：confirmed、confirmed_at、base_commit；沒有 supersedes 時其他 confirmed 維持不變', async ($, on) => {
  const w = world(on, { files: { [`${SPECS}/old-1.json`]: oldSpec('old-1') } })
  await $.tool.call(plan() as any)
  const p = specPath(w)
  const id = readJson(w, p).id
  const r = await $.tool.call({ tool: CONFIRM, spec_id: id } as any)
  const spec = readJson(w, p)
  expect(spec.status).toBe('confirmed')
  expect(spec.confirmed_at).toMatch(/^\d{4}-/)
  expect(spec.base_commit).toBe('abc123')
  expect(w.files.get(`${SPECS}/old-1.json`)).toBe(oldSpec('old-1'))
  expect(w.asked[0]).toContain('共 2 條')
  expect(w.asked[0]).toContain('0 個未解問題')
  expect(textOf(r)).toContain('abc123')
  expect(textOf(r)).not.toContain('已標 superseded')
})

test('confirm_plan：連續確認兩份並存的規格，兩份都是 confirmed', async ($, on) => {
  const w = world(on)
  await $.tool.call(plan({ slug: 'mac-side' }) as any)
  const a = lastSpecPath(w)
  await $.tool.call(plan({ slug: 'cloud-side' }) as any)
  const b = lastSpecPath(w)
  expect(a).not.toBe(b)
  await $.tool.call({ tool: CONFIRM, spec_id: readJson(w, a).id } as any)
  await $.tool.call({ tool: CONFIRM, spec_id: readJson(w, b).id } as any)
  expect(readJson(w, a).status).toBe('confirmed')
  expect(readJson(w, b).status).toBe('confirmed')
})

test('confirm_plan：只把 supersedes 列出的規格標 superseded，略過不存在與 id 不符者', async ($, on) => {
  const mismatch = JSON.stringify({ ...JSON.parse(oldSpec('other-id')) })
  const w = world(on, {
    files: {
      [`${SPECS}/old-1.json`]: oldSpec('old-1'),
      [`${SPECS}/keep-1.json`]: oldSpec('keep-1'),
      [`${SPECS}/mis.json`]: mismatch,
    },
  })
  await $.tool.call(plan({ supersedes: ['old-1', 'nope-9', 'mis', '../x'] }) as any)
  const p = specPath(w)
  const id = readJson(w, p).id
  expect(readJson(w, p).supersedes).toEqual(['old-1', 'nope-9', 'mis', '../x'])
  const r = await $.tool.call({ tool: CONFIRM, spec_id: id } as any)
  expect(readJson(w, p).status).toBe('confirmed')
  expect(readJson(w, `${SPECS}/old-1.json`).status).toBe('superseded')
  expect(w.files.get(`${SPECS}/keep-1.json`)).toBe(oldSpec('keep-1'))
  expect(w.files.get(`${SPECS}/mis.json`)).toBe(mismatch)
  expect(w.writes.some(x => x.includes('..') || x.endsWith('/nope-9.json'))).toBe(false)
  expect(textOf(r)).toMatch(/已標 superseded：\n- old-1/)
  expect(w.asked[0]).toContain('old-1')
  expect(textOf(r)).not.toContain('nope-9')
})

test('submit_plan 重派：不帶 supersedes 保留原值，帶 [] 則清空', async ($, on) => {
  const w = world(on)
  await $.tool.call(plan({ supersedes: ['old-1'] }) as any)
  const p = specPath(w)
  const id = readJson(w, p).id
  await $.tool.call(plan({ spec_id: id }) as any)
  expect(readJson(w, p).supersedes).toEqual(['old-1'])
  await $.tool.call(plan({ spec_id: id, supersedes: [] }) as any)
  expect(readJson(w, p).supersedes).toEqual([])
})

test('confirm_plan：列出的舊規格已是 superseded → 不重寫、回傳不含「已標 superseded」', async ($, on) => {
  const done = JSON.stringify({ ...JSON.parse(oldSpec('old-1')), status: 'superseded' })
  const w = world(on, { files: { [`${SPECS}/old-1.json`]: done } })
  await $.tool.call(plan({ supersedes: ['old-1'] }) as any)
  const p = specPath(w)
  const before = w.writes.length
  const r = await $.tool.call({ tool: CONFIRM, spec_id: readJson(w, p).id } as any)
  expect(w.files.get(`${SPECS}/old-1.json`)).toBe(done)
  expect(w.writes.slice(before).some(x => x.endsWith('/old-1.json'))).toBe(false)
  expect(textOf(r)).not.toContain('已標 superseded')
})

test('confirm_plan：列出的舊規格是 draft → 標 superseded', async ($, on) => {
  const w = world(on, { files: { [`${SPECS}/old-1.json`]: JSON.stringify({ ...JSON.parse(oldSpec('old-1')), status: 'draft' }) } })
  await $.tool.call(plan({ supersedes: ['old-1'] }) as any)
  const p = specPath(w)
  await $.tool.call({ tool: CONFIRM, spec_id: readJson(w, p).id } as any)
  expect(readJson(w, `${SPECS}/old-1.json`).status).toBe('superseded')
})

test('confirm_plan：supersedes 含自己 id → 自己仍為 confirmed', async ($, on) => {
  const w = world(on)
  await $.tool.call(plan() as any)
  const p = specPath(w)
  const id = readJson(w, p).id
  await $.tool.call(plan({ spec_id: id, supersedes: [id] }) as any)
  const r = await $.tool.call({ tool: CONFIRM, spec_id: id } as any)
  expect(readJson(w, p).status).toBe('confirmed')
  expect(textOf(r)).not.toContain('已標 superseded')
})

for (const [answer, label] of [['取消', '取消'], ['修改', '修改'], ['把 R2 拆開', '修改（Other 輸入）']] as const) {
  test(`confirm_plan ${label}：維持 draft`, async ($, on) => {
    const w = world(on, { answer })
    await $.tool.call(plan() as any)
    const p = specPath(w)
    const id = readJson(w, p).id
    const r = await $.tool.call({ tool: CONFIRM, spec_id: id } as any)
    expect(readJson(w, p).status).toBe('draft')
    expect(readJson(w, p).confirmed_at).toBe(undefined)
    if (answer === '把 R2 拆開') expect(textOf(r)).toContain('把 R2 拆開')
  })
}

test('confirm_plan $.ui.ask reject（-p 模式）：維持 draft', async ($, on) => {
  const w = world(on, { answer: 'reject' })
  await $.tool.call(plan() as any)
  const p = specPath(w)
  const id = readJson(w, p).id
  const r = await $.tool.call({ tool: CONFIRM, spec_id: id } as any)
  expect(readJson(w, p).status).toBe('draft')
  expect(textOf(r)).toContain(`${id}（draft）`)
})

test('已 confirmed 的規格經 submit_plan 修改 → 回 draft、清掉 confirmed_at', async ($, on) => {
  const w = world(on)
  await $.tool.call(plan() as any)
  const p = specPath(w)
  const id = readJson(w, p).id
  await $.tool.call({ tool: CONFIRM, spec_id: id } as any)
  expect(readJson(w, p).status).toBe('confirmed')
  await $.tool.call({ ...plan({ spec_id: id }), agentId: 'a1' } as any)
  const spec = readJson(w, p)
  expect(spec.status).toBe('draft')
  expect(spec.confirmed_at).toBe(undefined)
  expect(spec.base_commit).toBe(undefined)
})

test('根目錄解析：git 失敗退回 session.cwd', async ($, on) => {
  const w = world(on, { git: false })
  await $.tool.call(plan() as any)
  expect(specPath(w).startsWith(`${ROOT}/context/specs/`)).toBe(true)
})

test('寫入防護：擋 context/specs/x.json，放行其他', async ($, on) => {
  const w = world(on, { files: { [`${SPECS}/x.json`]: '{}' } })
  let reached = 0
  on('tool.call', { tool: 'Write' }, () => { reached++; return { result: { type: 'update' } } as never })
  on('tool.call', { tool: 'Edit' }, () => { reached++; return { result: { type: 'update' } } as never })
  const denied = await $.tool.call({ tool: 'Write', file_path: `${SPECS}/x.json`, content: '{}' } as any)
  expect(denied.deny).toContain('submit_plan')
  const deniedNew = await $.tool.call({ tool: 'Write', file_path: `${SPECS}/new.json`, content: '{}' } as any)
  expect(deniedNew.deny).toContain('submit_plan')
  const deniedEdit = await $.tool.call({ tool: 'Edit', file_path: `${SPECS}/x.json`, old_string: 'a', new_string: 'b' } as any)
  expect(deniedEdit.deny).toContain('submit_plan')
  expect(reached).toBe(0)
  for (const p of [`${ROOT}/context/progress.md`, `${SPECS}/sub/x.json`, `${SPECS}/x.md`, `${ROOT}/src/a.ts`]) {
    const ok = await $.tool.call({ tool: 'Write', file_path: p, content: 'x' } as any)
    expect(ok.deny).toBe(undefined)
  }
  expect(reached).toBe(4)
  void w
})

test('Agent hook：system1:planner 不改 model，回來後附規格摘要 context', async ($, on) => {
  const w = world(on)
  let reached: any
  on('tool.call', { tool: 'Agent' }, async (_: unknown, e: any) => {
    reached = e
    await $.tool.call(plan() as any) // 模擬 planner 在子 agent 內送出規格
    return { result: { agentId: 'a', content: [], totalToolUseCount: 0, totalDurationMs: 0, totalTokens: 0 } } as never
  })
  const r: any = await $.tool.call({ tool: 'Agent', description: 'd', prompt: 'p', subagent_type: 'system1:planner', model: 'sonnet' })
  expect(reached.model).toBe('sonnet')
  expect(r.context?.join('\n')).toContain('system1 規格摘要')
  expect(r.context?.join('\n')).toContain(readJson(w, specPath(w)).id)
})

test('Agent hook：其他 system1: agent 不附 context', async ($, on) => {
  world(on)
  on('tool.call', { tool: 'Agent' }, () => ({ result: { agentId: 'a', content: [], totalToolUseCount: 0, totalDurationMs: 0, totalTokens: 0 } }) as never)
  const r: any = await $.tool.call({ tool: 'Agent', description: 'd', prompt: 'p', subagent_type: 'system1:other' })
  expect(r.context).toBe(undefined)
})

import { SPEC_TAIL } from './prompts'

const skillWorld = (on: any, lower?: (e: any) => string) => {
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text }) as never)
  return on('skill.prompt', (_: unknown, e: any) => ({ text: lower ? lower(e) : e.text }) as never)
}

test('skill.prompt：grilling 附加一次 SPEC_TAIL，原文在前', async ($, on) => {
  skillWorld(on)
  const r = await $.skill.prompt({ skill: 'grilling', text: 'ORIGINAL' })
  expect(r.text.startsWith('ORIGINAL')).toBe(true)
  expect(r.text.split(SPEC_TAIL).length - 1).toBe(1)
  await $.prompt.submit({ text: 'p' } as any) // 換回合
  const q = await $.skill.prompt({ skill: 'mattpocock-skills:grilling', text: 'ORIGINAL' })
  expect(q.text.split(SPEC_TAIL).length - 1).toBe(1)
})

test('skill.prompt：同一回合 grill-with-docs → grilling 只有第一個被附加', async ($, on) => {
  skillWorld(on)
  const a = await $.skill.prompt({ skill: 'grill-with-docs', text: 'DOCS' })
  const b = await $.skill.prompt({ skill: 'grilling', text: 'GRILL' })
  expect(a.text.startsWith('DOCS')).toBe(true)
  expect(a.text.split(SPEC_TAIL).length - 1).toBe(1)
  expect(b.text).toBe('GRILL')
})

test('skill.prompt：名稱含 grill／plan（不分大小寫、含前綴）會附加', async ($, on) => {
  skillWorld(on)
  for (const skill of ['grill-me', 'writing-plans', 'Planning', 'x:PLAN-review']) {
    // 每個 skill 之間以 prompt.submit 換回合，避免旗標互相影響
    await $.prompt.submit({ text: 'p' } as any)
    const r = await $.skill.prompt({ skill, text: 'T' })
    expect(r.text.split(SPEC_TAIL).length - 1, skill).toBe(1)
  }
})

test('skill.prompt：domain-modeling、tdd 不附加', async ($, on) => {
  skillWorld(on)
  for (const skill of ['domain-modeling', 'tdd']) {
    const r = await $.skill.prompt({ skill, text: 'T' })
    expect(r.text, skill).toBe('T')
  }
})

test('skill.prompt：經過 prompt.submit 後，下一個 grilling 又會附加', async ($, on) => {
  skillWorld(on)
  const a = await $.skill.prompt({ skill: 'grilling', text: 'A' })
  const b = await $.skill.prompt({ skill: 'grilling', text: 'B' })
  await $.prompt.submit({ text: 'p' } as any)
  const c = await $.skill.prompt({ skill: 'grilling', text: 'C' })
  expect(a.text).toContain(SPEC_TAIL)
  expect(b.text).toBe('B')
  expect(c.text).toContain(SPEC_TAIL)
})

test('skill.prompt：其他 skill 不變', async ($, on) => {
  skillWorld(on)
  const r = await $.skill.prompt({ skill: 'commit', text: 'X' })
  expect(r.text).toBe('X')
})

test('skill.prompt：下層 hook 也附加時兩段都保留', async ($, on) => {
  skillWorld(on, e => e.text + '\n[OTHER]')
  const r = await $.skill.prompt({ skill: 'grilling', text: 'ORIGINAL' })
  expect(r.text).toContain('[OTHER]')
  expect(r.text).toContain(SPEC_TAIL)
  expect(r.text.startsWith('ORIGINAL')).toBe(true)
})

test('R3：session.start 註冊一次 run_reviewer', async ($, on) => {
  const w = world(on)
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: ROOT } as any)
  expect(w.registered.tools.filter(t => t.name === 'run_reviewer')).toHaveLength(1)
})

test('R4：session.start 註冊一次 reviewer 指令', async ($, on) => {
  const w = world(on)
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: ROOT } as any)
  expect(w.registered.commands.filter(c => c.name === 'reviewer')).toHaveLength(1)
})

test('session.start：一個註冊失敗不連帶其他', async ($, on) => {
  const w = world(on, { failTool: 'submit_plan' })
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: ROOT } as any)
  expect(w.registered.tools.map(t => t.name)).toEqual(['confirm_plan', 'record_cold_read', 'run_reviewer'])
  expect(w.registered.agents.length).toBe(1)
})

test('agent.spawn：system1:planner 強制前景，其他不動', async ($, on) => {
  let seen: any[] = []
  on('agent.spawn', (_: unknown, e: any) => { seen.push(e.background); return { model: 'opus', agentId: 'a' } as never })
  world(on)
  await $.agent.spawn({ prompt: 'p', subagentType: 'system1:planner', background: true } as any)
  await $.agent.spawn({ prompt: 'p', subagentType: 'general-purpose', background: true } as any)
  expect(seen).toEqual([false, true])
})

test('寫入防護：context/specs 資料夾不存在時仍擋；Context/Specs 大小寫別名也擋；含 .. 的未建路徑擋', async ($, on) => {
  world(on) // 沒有任何檔案：specs 資料夾不存在
  let reached = 0
  on('tool.call', { tool: 'Write' }, () => { reached++; return { result: { type: 'create' } } as never })
  for (const p of [`${SPECS}/x.json`, `${ROOT}/Context/Specs/x.json`, `${ROOT}/context/nope/../specs/x.json`, 'context/specs/x.json']) {
    const r = await $.tool.call({ tool: 'Write', file_path: p, content: '{}' } as any)
    expect(r.deny).toContain('submit_plan')
  }
  expect(reached).toBe(0)
  const ok = await $.tool.call({ tool: 'Write', file_path: `${ROOT}/context/other/x.json`, content: '{}' } as any)
  expect(ok.deny).toBe(undefined)
})

test('不信任檔案內容的 id：內容 id 與檔名不符的規格視為不存在，也不被覆寫或 superseded', async ($, on) => {
  const evil = JSON.stringify({ schema: 1, id: '../../x', status: 'confirmed', confirmed_at: '2026-01-01T00:00:00.000Z', requirements: [], checks: {} })
  const mismatch = JSON.stringify({ schema: 1, id: 'other-id', status: 'confirmed', confirmed_at: '2026-01-01T00:00:00.000Z', requirements: [], checks: {} })
  const w = world(on, { files: { [`${SPECS}/evil.json`]: evil, [`${SPECS}/mis.json`]: mismatch } })
  const r = await $.tool.call(plan({ spec_id: 'evil' }) as any)
  expect(textOf(r)).toContain('找不到')
  expect(w.writes.length).toBe(0)
  // confirm 新規格時不碰這兩個
  await $.tool.call(plan() as any)
  const id = readJson(w, specPath(w)).id
  await $.tool.call({ tool: CONFIRM, spec_id: id } as any)
  expect(w.files.get(`${SPECS}/evil.json`)).toBe(evil)
  expect(w.files.get(`${SPECS}/mis.json`)).toBe(mismatch)
  expect(w.writes.every(p => p.startsWith(SPECS + '/'))).toBe(true)
  expect(w.writes.some(p => p.includes('..'))).toBe(false)
})

test('confirm_plan：詢問期間規格被更新 → 不確認', async ($, on) => {
  const w = world(on, {
    onAsk: w => {
      const p = [...w.files.keys()].find(k => k.startsWith(SPECS + '/'))!
      const s = JSON.parse(w.files.get(p)!)
      s.checks.round = 2
      w.files.set(p, JSON.stringify(s))
    },
  })
  await $.tool.call(plan() as any)
  const p = specPath(w)
  const id = readJson(w, p).id
  const r = await $.tool.call({ tool: CONFIRM, spec_id: id } as any)
  expect(textOf(r)).toContain('規格已更新，請重新確認'.replace('規格已更新', `規格 ${id} 已更新`))
  expect(readJson(w, p).status).toBe('draft')
})

// ---- confirm_plan 批次 ----
const mk = async ($: any, w: World, slug: string) => {
  await $.tool.call(plan({ slug }) as any)
  const p = lastSpecPath(w)
  return { p, id: readJson(w, p).id as string }
}
const setStatus = (w: World, p: string, status: string) => w.files.set(p, JSON.stringify({ ...readJson(w, p), status }))
const confirmMany = ($: any, ...ids: string[]) => $.tool.call({ tool: CONFIRM, spec_ids: ids } as any)

test('confirm_plan 批次：兩份 draft 一次確認，只問一次、confirmed_at 相同', async ($, on) => {
  const w = world(on)
  const a = await mk($, w, 'part-a')
  const b = await mk($, w, 'part-b')
  const r = await confirmMany($, a.id, b.id)
  expect(w.asked.length).toBe(1)
  expect(w.asked[0]).toContain('確認以下 2 份規格？')
  expect(readJson(w, a.p).status).toBe('confirmed')
  expect(readJson(w, b.p).status).toBe('confirmed')
  expect(readJson(w, a.p).confirmed_at).toBe(readJson(w, b.p).confirmed_at)
  expect(textOf(r)).toContain('已確認規格：')
  expect(textOf(r)).toContain(`- ${a.id}：${a.p}`)
  expect(textOf(r)).toContain(`- ${b.id}：${b.p}`)
})

test('confirm_plan 批次：三份 superseded 一次改回 confirmed', async ($, on) => {
  const w = world(on)
  const xs = [await mk($, w, 'r-a'), await mk($, w, 'r-b'), await mk($, w, 'r-c')]
  for (const x of xs) setStatus(w, x.p, 'superseded')
  await confirmMany($, ...xs.map(x => x.id))
  expect(w.asked.length).toBe(1)
  for (const x of xs) expect(readJson(w, x.p).status).toBe('confirmed')
})

test('confirm_plan 批次：混合不存在、已 confirmed、draft → 只確認 draft；全部無效不詢問', async ($, on) => {
  const w = world(on, { files: { [`${SPECS}/old-1.json`]: oldSpec('old-1') } })
  const d = await mk($, w, 'only-draft')
  const r = await confirmMany($, 'nope-9', 'old-1', d.id, 'bad id')
  const t = textOf(r)
  expect(w.asked.length).toBe(1)
  expect(readJson(w, d.p).status).toBe('confirmed')
  expect(t).toContain('- nope-9（找不到）')
  expect(t).toContain('- bad id（格式不符）')
  expect(t).toContain('原本就是 confirmed：\n- old-1')
})

test('confirm_plan 批次：全部無效 → 不詢問，回傳不含「已確認規格」', async ($, on) => {
  const w = world(on)
  const r = await confirmMany($, 'nope-9')
  expect(w.asked.length).toBe(0)
  expect(textOf(r)).toContain('- nope-9（找不到）')
  expect(textOf(r)).not.toContain('已確認規格')
})

for (const answer of ['取消', '修改'] as const) {
  test(`confirm_plan 批次 ${answer}：各份維持原狀態`, async ($, on) => {
    const w = world(on, { answer })
    const a = await mk($, w, 'k-a')
    const b = await mk($, w, 'k-b')
    setStatus(w, b.p, 'superseded')
    const r = await confirmMany($, a.id, b.id)
    expect(readJson(w, a.p).status).toBe('draft')
    expect(readJson(w, b.p).status).toBe('superseded')
    expect(textOf(r)).toContain('維持原狀態')
    expect(textOf(r)).toContain(`- ${a.id}（draft）`)
    expect(textOf(r)).toContain(`- ${b.id}（superseded）`)
    if (answer === '修改') expect(textOf(r)).toContain('spec_ids')
  })
}

test('confirm_plan 批次：詢問期間其中一份被改寫 → 兩份都不確認並點名', async ($, on) => {
  const w = world(on, {
    onAsk: w => {
      const p = [...w.files.keys()].filter(k => k.startsWith(SPECS + '/')).sort()[1]!
      const s = JSON.parse(w.files.get(p)!)
      s.checks.revision = 2
      w.files.set(p, JSON.stringify(s))
    },
  })
  const a = await mk($, w, 'c-a')
  const b = await mk($, w, 'c-b')
  const ps = [a, b].sort((x, y) => (x.p < y.p ? -1 : 1))
  const r = await confirmMany($, a.id, b.id)
  expect(textOf(r)).toContain(`規格 ${ps[1]!.id} 已更新，請重新確認`)
  expect(textOf(r)).not.toContain(ps[0]!.id)
  expect(readJson(w, a.p).status).toBe('draft')
  expect(readJson(w, b.p).status).toBe('draft')
})

test('confirm_plan 批次：B 的 supersedes 含同批 A → A 仍為 confirmed', async ($, on) => {
  const w = world(on, { files: { [`${SPECS}/old-1.json`]: oldSpec('old-1') } })
  const a = await mk($, w, 's-a')
  const b = await mk($, w, 's-b')
  await $.tool.call(plan({ slug: 's-b', spec_id: b.id, supersedes: [a.id, 'old-1'] }) as any)
  const r = await confirmMany($, a.id, b.id)
  expect(readJson(w, a.p).status).toBe('confirmed')
  expect(readJson(w, b.p).status).toBe('confirmed')
  expect(readJson(w, `${SPECS}/old-1.json`).status).toBe('superseded')
  expect(textOf(r)).toMatch(/已標 superseded：\n- old-1\n/)
  expect(textOf(r).split('已標 superseded：')[1]).not.toContain(a.id)
})

test('confirm_plan：沒帶任何 id → 請帶 spec_ids；只帶 spec_ids 可運作', async ($, on) => {
  const w = world(on)
  expect(textOf(await $.tool.call({ tool: CONFIRM } as any))).toContain('請帶 spec_ids')
  expect(textOf(await $.tool.call({ tool: CONFIRM, spec_ids: 'x' } as any))).toContain('請帶 spec_ids')
  const a = await mk($, w, 'solo')
  await $.tool.call({ tool: CONFIRM, spec_ids: [a.id] } as any)
  expect(readJson(w, a.p).status).toBe('confirmed')
})

test('confirm_plan 批次：兩份各帶不同 supersedes → 兩個舊規格都標 superseded', async ($, on) => {
  const w = world(on, { files: { [`${SPECS}/old-1.json`]: oldSpec('old-1'), [`${SPECS}/old-2.json`]: oldSpec('old-2') } })
  const a = await mk($, w, 'm-a')
  const b = await mk($, w, 'm-b')
  await $.tool.call(plan({ slug: 'm-a', spec_id: a.id, supersedes: ['old-1'] }) as any)
  await $.tool.call(plan({ slug: 'm-b', spec_id: b.id, supersedes: ['old-2'] }) as any)
  const r = await confirmMany($, a.id, b.id)
  expect(readJson(w, `${SPECS}/old-1.json`).status).toBe('superseded')
  expect(readJson(w, `${SPECS}/old-2.json`).status).toBe('superseded')
  expect(textOf(r)).toMatch(/已標 superseded：\n- old-1\n- old-2\n/)
})

test('confirm_plan 批次：第二份寫入失敗 → 略過（寫入失敗），第一份 confirmed，失敗者的 supersedes 不標', async ($, on) => {
  let failId = ''
  const w = world(on, {
    files: { [`${SPECS}/old-2.json`]: oldSpec('old-2') },
    failWrite: p => failId !== '' && p.endsWith(`/${failId}.json`),
  })
  const a = await mk($, w, 'w-a')
  const b = await mk($, w, 'w-b')
  await $.tool.call(plan({ slug: 'w-b', spec_id: b.id, supersedes: ['old-2'] }) as any)
  failId = b.id
  const r = await confirmMany($, a.id, b.id)
  expect(readJson(w, a.p).status).toBe('confirmed')
  expect(readJson(w, b.p).status).toBe('draft')
  expect(textOf(r)).toContain(`- ${b.id}（寫入失敗）`)
  expect(textOf(r)).not.toContain('已標 superseded')
  expect(w.files.get(`${SPECS}/old-2.json`)).toBe(oldSpec('old-2'))
})

test('confirm_plan 批次：$.ui.ask reject → 各份維持原狀態、回傳含無法詢問', async ($, on) => {
  const w = world(on, { answer: 'reject' })
  const a = await mk($, w, 'j-a')
  const b = await mk($, w, 'j-b')
  const r = await confirmMany($, a.id, b.id)
  expect(readJson(w, a.p).status).toBe('draft')
  expect(readJson(w, b.p).status).toBe('draft')
  expect(textOf(r)).toContain('無法詢問')
  expect(textOf(r)).toContain(`- ${b.id}（draft）`)
})

test('confirm_plan 批次：全部已 confirmed → 不詢問', async ($, on) => {
  const w = world(on, { files: { [`${SPECS}/old-1.json`]: oldSpec('old-1'), [`${SPECS}/old-2.json`]: oldSpec('old-2') } })
  const r = await confirmMany($, 'old-1', 'old-2')
  expect(w.asked.length).toBe(0)
  expect(textOf(r)).toContain('原本就是 confirmed')
  expect(textOf(r)).not.toContain('已確認規格')
})

test('confirm_plan：spec_id 與 spec_ids 帶同一 id → 只處理一次；非字串元素列入略過', async ($, on) => {
  const w = world(on)
  const a = await mk($, w, 'dup')
  const before = w.writes.length
  const r = await $.tool.call({ tool: CONFIRM, spec_id: a.id, spec_ids: [a.id, 42] } as any)
  expect(w.writes.length - before).toBe(1)
  expect(w.asked[0]).toContain('確認以下 1 份規格？')
  expect(textOf(r)).toContain('- 42（格式不符）')
})

// ---- record_cold_read（R26–R31b）----
const RECORD = 'mcp__system1__record_cold_read'
const rec = (spec_id: string, o: Record<string, unknown> = {}) =>
  ({ tool: RECORD, spec_id, round: 1, comments: [{ text: 'c1', disposition: 'rebut', reason: 'r' }], unresolved: [], ...o }) as any

test('record_cold_read inputSchema：欄位、disposition enum、unresolved 欄位（R28、R28b、R28c、R28d）', async ($, on) => {
  const w = world(on)
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: ROOT } as any)
  const t = w.registered.tools.filter(x => x.name === 'record_cold_read')
  expect(t.length).toBe(1)
  const props = t[0].inputSchema.properties
  expect(Object.keys(props).sort()).toEqual(['comments', 'round', 'spec_id', 'unresolved'])
  expect(Object.keys(props.comments.items.properties).sort()).toEqual(['disposition', 'reason', 'text'])
  expect(props.comments.items.properties.disposition.enum).toEqual(['edit_brief', 'replan', 'rebut'])
  expect(Object.keys(props.unresolved.items.properties).sort()).toEqual(['claude_argument', 'reviewer_argument', 'text'])
})

test('record_cold_read：寫入 comments（R27）與 unresolved（R27b），不動 status', async ($, on) => {
  const w = world(on)
  await $.tool.call(plan() as any)
  const p = specPath(w)
  const id = readJson(w, p).id
  await $.tool.call(rec(id, { unresolved: [{ text: 'u', reviewer_argument: 'u1', claude_argument: 'v1' }] }))
  const s = readJson(w, p)
  expect(s.checks.cold_read[0].comments[0].text).toBe('c1')
  expect(JSON.stringify(s.checks.cold_read)).toContain('u1')
  expect(s.status).toBe('draft')
  expect(s.checks.round).toBe(1)
})

test('record_cold_read：不存在的 spec_id → 不寫檔（R29）', async ($, on) => {
  const w = world(on)
  await $.tool.call(rec('nope'))
  expect(w.writes.length).toBe(0)
})

test('record_cold_read：格式錯誤 → 不寫檔', async ($, on) => {
  const w = world(on)
  await $.tool.call(plan() as any)
  const n = w.writes.length
  await $.tool.call(rec(readJson(w, specPath(w)).id, { round: 0 }))
  expect(w.writes.length).toBe(n)
})

test('submit_plan 重送後 record_cold_read：c1 與 c2 並存（R31b）', async ($, on) => {
  const w = world(on)
  await $.tool.call(plan() as any)
  const p = specPath(w)
  const id = readJson(w, p).id
  await $.tool.call(rec(id))
  await $.tool.call(plan({ spec_id: id }) as any)
  await $.tool.call(rec(id, { comments: [{ text: 'c2', disposition: 'rebut', reason: 'r' }] }))
  const texts = readJson(w, p).checks.cold_read.map((c: any) => c.comments[0].text)
  expect(texts).toEqual(['c1', 'c2'])
})

test('confirm_plan：舊檔含 checks.layer3 → confirmed（R20）', async ($, on) => {
  const w = world(on)
  await $.tool.call(plan() as any)
  const p = specPath(w)
  const s = readJson(w, p)
  s.checks.layer3 = { R1: ['x'] }
  w.files.set(p, JSON.stringify(s))
  await $.tool.call({ tool: CONFIRM, spec_id: s.id } as any)
  expect(readJson(w, p).status).toBe('confirmed')
})

test('confirm_plan：條目 verify_by 為 jev 的舊檔 → confirmed（R20b）', async ($, on) => {
  const w = world(on)
  await $.tool.call(plan() as any)
  const p = specPath(w)
  const s = readJson(w, p)
  s.requirements[0].verify_by = 'jev'
  w.files.set(p, JSON.stringify(s))
  await $.tool.call({ tool: CONFIRM, spec_id: s.id } as any)
  expect(readJson(w, p).status).toBe('confirmed')
})

test('confirm_plan：checks 無 layer3 → confirmed（R21）', async ($, on) => {
  const w = world(on)
  await $.tool.call(plan() as any)
  const p = specPath(w)
  expect('layer3' in readJson(w, p).checks).toBe(false)
  await $.tool.call({ tool: CONFIRM, spec_id: readJson(w, p).id } as any)
  expect(readJson(w, p).status).toBe('confirmed')
})

test('confirm_plan 等待使用者時 record_cold_read 寫入 → confirmed，cold_read 仍含該筆（R30）', async ($, on) => {
  let id = ''
  const w = world(on, { onAsk: async () => { await $.tool.call(rec(id, { comments: [{ text: 'during-ask', disposition: 'rebut', reason: 'r' }] })) } })
  await $.tool.call(plan() as any)
  const p = specPath(w)
  id = readJson(w, p).id
  await $.tool.call({ tool: CONFIRM, spec_id: id } as any)
  const s = readJson(w, p)
  expect(s.status).toBe('confirmed')
  expect(JSON.stringify(s.checks.cold_read)).toContain('during-ask')
})

test('confirm_plan 最終重讀前後與寫回之間完成的 record_cold_read 不遺失（設計 §3）', async ($, on) => {
  let id = ''
  let pending: Promise<unknown> | undefined
  const w = world(on, { onGit: () => { pending = $.tool.call(rec(id, { comments: [{ text: 'late', disposition: 'rebut', reason: 'r' }] })) } })
  await $.tool.call(plan() as any)
  const p = specPath(w)
  id = readJson(w, p).id
  await $.tool.call({ tool: CONFIRM, spec_id: id } as any)
  await pending
  const s = readJson(w, p)
  expect(s.status).toBe('confirmed')
  expect(JSON.stringify(s.checks.cold_read)).toContain('late')
})

test('confirm_plan 詢問文字：冷讀狀態只取本版紀錄', async ($, on) => {
  const w = world(on, { answer: '取消' })
  await $.tool.call(plan() as any)
  const p = specPath(w)
  const id = readJson(w, p).id
  await $.tool.call({ tool: CONFIRM, spec_id: id } as any)
  expect(w.asked[0]).toContain('尚無本版冷讀紀錄')
  await $.tool.call(rec(id, { unresolved: [{ text: 'u', reviewer_argument: 'a', claude_argument: 'b' }] }))
  await $.tool.call({ tool: CONFIRM, spec_id: id } as any)
  expect(w.asked[1]).toContain('1 項冷讀未同意')
  await $.tool.call(plan({ spec_id: id }) as any) // round 變 2：舊紀錄不算本版
  await $.tool.call({ tool: CONFIRM, spec_id: id } as any)
  expect(w.asked[2]).toContain('尚無本版冷讀紀錄')
})

// ───────────────────── 審查者可切換：規格紀錄（T2） ─────────────────────
const PIN_G = { reviewer: 'grok', billing: 'sub', model: 'm1' }
const pinSpec = (w: World, p: string, pin: object | undefined) => {
  const s = readJson(w, p)
  if (pin) s.checks.reviewer = pin
  else delete s.checks.reviewer
  w.files.set(p, JSON.stringify(s))
}
const mkPinned = async ($: any, w: World, slug: string, pin: object | undefined = PIN_G) => {
  const x = await mk($, w, slug)
  pinSpec(w, x.p, pin)
  return x
}

test('R36e：含 checks.reviewer 的 draft 以同 spec_id 重送 submit_plan → checks.reviewer 不變', async ($, on) => {
  const w = world(on)
  const a = await mkPinned($, w, 'r36e')
  await $.tool.call(plan({ slug: 'r36e', spec_id: a.id }) as any)
  expect(readJson(w, a.p).checks.reviewer).toEqual(PIN_G)
})

test('R38d：含 checks.reviewer 的 confirmed 規格以同 spec_id 重送 submit_plan → 沒有 checks.reviewer', async ($, on) => {
  const w = world(on)
  const a = await mkPinned($, w, 'r38d')
  setStatus(w, a.p, 'confirmed')
  await $.tool.call(plan({ slug: 'r38d', spec_id: a.id }) as any)
  expect(readJson(w, a.p).status).toBe('draft')
  expect('reviewer' in readJson(w, a.p).checks).toBe(false)
})

// 要求修改（含自由輸入）清除固定；取消不動；只動本次詢問的規格
for (const [r, answer, expectCleared] of [['R38', '修改', true], ['R38b', 'x', true], ['R38e', '取消', false]] as const) {
  test(`${r}：confirm_plan 答「${answer}」→ checks.reviewer ${expectCleared ? '被清除' : '不變'}`, async ($, on) => {
    const w = world(on, { answer })
    const a = await mkPinned($, w, `${r.toLowerCase()}-a`)
    await $.tool.call({ tool: CONFIRM, spec_id: a.id } as any)
    if (expectCleared) expect('reviewer' in readJson(w, a.p).checks).toBe(false)
    else expect(readJson(w, a.p).checks.reviewer).toEqual(PIN_G)
    expect(readJson(w, a.p).status).toBe('draft')
  })
}

for (const [r, answer] of [['R38c', '修改'], ['R38i', 'x']] as const) {
  test(`${r}：confirm_plan 詢問兩份含 checks.reviewer 的 draft、答「${answer}」→ 兩份都沒有`, async ($, on) => {
    const w = world(on, { answer })
    const a = await mkPinned($, w, `${r.toLowerCase()}-a`)
    const b = await mkPinned($, w, `${r.toLowerCase()}-b`, { reviewer: 'codex', billing: 'sub' })
    await confirmMany($, a.id, b.id)
    expect('reviewer' in readJson(w, a.p).checks).toBe(false)
    expect('reviewer' in readJson(w, b.p).checks).toBe(false)
  })
}

for (const [r, answer] of [['R38g', '修改'], ['R38h', 'x']] as const) {
  test(`${r}：規格 A 含 checks.reviewer，confirm_plan 只詢問 B、答「${answer}」→ A 不變`, async ($, on) => {
    const w = world(on, { answer })
    const a = await mkPinned($, w, `${r.toLowerCase()}-a`)
    const b = await mkPinned($, w, `${r.toLowerCase()}-b`, { reviewer: 'codex', billing: 'sub' })
    await $.tool.call({ tool: CONFIRM, spec_id: b.id } as any)
    expect(readJson(w, a.p).checks.reviewer).toEqual(PIN_G)
    expect('reviewer' in readJson(w, b.p).checks).toBe(false)
  })
}

test('R38：「確認」保留 checks.reviewer', async ($, on) => {
  const w = world(on)
  const a = await mkPinned($, w, 'keep')
  await $.tool.call({ tool: CONFIRM, spec_id: a.id } as any)
  expect(readJson(w, a.p).status).toBe('confirmed')
  expect(readJson(w, a.p).checks.reviewer).toEqual(PIN_G)
})

test('R40：record_cold_read 的 unresolved 每筆含 text、reviewer_argument、claude_argument', async ($, on) => {
  const w = world(on)
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: ROOT } as any)
  const props = w.registered.tools.find(t => t.name === 'record_cold_read').inputSchema.properties.unresolved.items
  expect(Object.keys(props.properties).sort()).toEqual(['claude_argument', 'reviewer_argument', 'text'])
  expect([...props.required].sort()).toEqual(['claude_argument', 'reviewer_argument', 'text'])
})

test('R40b：record_cold_read 帶 unresolved reviewer_argument u1 → cold_read 紀錄含 u1', async ($, on) => {
  const w = world(on)
  const a = await mk($, w, 'r40b')
  await $.tool.call(rec(a.id, { unresolved: [{ text: 'u', reviewer_argument: 'u1', claude_argument: 'v1' }] }))
  expect(JSON.stringify(readJson(w, a.p).checks.cold_read)).toContain('"reviewer_argument":"u1"')
})

const legacyEntry = { round: 1, spec_round: 1, spec_revision: 1, at: 't', comments: [], unresolved: [{ text: 'u', codex_argument: 'old', claude_argument: 'v' }] }
test('R40c：confirm_plan 處理紀錄含 codex_argument 的規格、答「確認」→ confirmed', async ($, on) => {
  const w = world(on)
  const a = await mk($, w, 'r40c')
  const s = readJson(w, a.p)
  s.checks.cold_read = [legacyEntry]
  w.files.set(a.p, JSON.stringify(s))
  await $.tool.call({ tool: CONFIRM, spec_id: a.id } as any)
  expect(readJson(w, a.p).status).toBe('confirmed')
})

test('R40d：cold_read 舊紀錄用 codex_argument，再呼叫 record_cold_read → 舊紀錄內容不變', async ($, on) => {
  const w = world(on)
  const a = await mk($, w, 'r40d')
  const s = readJson(w, a.p)
  s.checks.cold_read = [legacyEntry]
  w.files.set(a.p, JSON.stringify(s))
  await $.tool.call(rec(a.id))
  const after = readJson(w, a.p).checks.cold_read
  expect(after).toHaveLength(2)
  expect(after[0]).toEqual(legacyEntry)
})

test('R41：checks.reviewer 為 grok＋sub＋m1，record_cold_read → 新紀錄存 grok、sub、m1', async ($, on) => {
  const w = world(on)
  const a = await mkPinned($, w, 'r41')
  await $.tool.call(rec(a.id))
  const e = readJson(w, a.p).checks.cold_read[0]
  expect([e.reviewer, e.billing, e.model]).toEqual(['grok', 'sub', 'm1'])
})

test('R41b：record_cold_read 的 inputSchema 沒有 reviewer、billing、model 欄位', async ($, on) => {
  const w = world(on)
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: ROOT } as any)
  const keys = Object.keys(w.registered.tools.find(t => t.name === 'record_cold_read').inputSchema.properties)
  for (const k of ['reviewer', 'billing', 'model']) expect(keys).not.toContain(k)
})

test('R41c：規格沒有 checks.reviewer，record_cold_read 帶 comments c1 → 紀錄含 c1', async ($, on) => {
  const w = world(on)
  const a = await mk($, w, 'r41c')
  await $.tool.call(rec(a.id))
  expect(readJson(w, a.p).checks.cold_read[0].comments[0].text).toBe('c1')
})

test('R41d：規格沒有 checks.reviewer → 新紀錄沒有 reviewer、billing、model 鍵', async ($, on) => {
  const w = world(on)
  const a = await mk($, w, 'r41d')
  await $.tool.call(rec(a.id))
  const e = readJson(w, a.p).checks.cold_read[0]
  for (const k of ['reviewer', 'billing', 'model']) expect(k in e).toBe(false)
})

test('R41e：A 的 checks.reviewer 為 grok、B 為 codex，對 B 呼叫 → 新紀錄存 codex', async ($, on) => {
  const w = world(on)
  const a = await mkPinned($, w, 'r41e-a')
  const b = await mkPinned($, w, 'r41e-b', { reviewer: 'codex', billing: 'sub' })
  await $.tool.call(rec(b.id))
  expect(readJson(w, b.p).checks.cold_read[0].reviewer).toBe('codex')
  expect(readJson(w, a.p).checks.cold_read).toBe(undefined)
})

test('R41g：checks.reviewer 為 codex＋sub、無 model → 新紀錄沒有 model 鍵', async ($, on) => {
  const w = world(on)
  const a = await mkPinned($, w, 'r41g', { reviewer: 'codex', billing: 'sub' })
  await $.tool.call(rec(a.id))
  const e = readJson(w, a.p).checks.cold_read[0]
  expect(e.reviewer).toBe('codex')
  expect('model' in e).toBe(false)
})

test('R41h：checks.reviewer 為 grok＋sub，呼叫 record_cold_read → checks.reviewer 不變', async ($, on) => {
  const w = world(on)
  const a = await mkPinned($, w, 'r41h', { reviewer: 'grok', billing: 'sub' })
  await $.tool.call(rec(a.id))
  expect(readJson(w, a.p).checks.reviewer).toEqual({ reviewer: 'grok', billing: 'sub' })
})

// pinEpoch 是 mod 執行期的模組狀態，測試檔 import 的是另一份實例，看不到 hook 內的 bump；
// 因此把「submit_plan 重送要不要作廢固定」抽成純函式 clearsPin 測，register.ts 以它決定是否 bumpPinEpoch。
import { clearsPin } from './plan'

test('submit_plan：第一次送出（無 prev）與 draft 重送（無 checks.reviewer）不作廢固定', () => {
  expect(clearsPin(null)).toBe(false)
  expect(clearsPin({ status: 'draft' })).toBe(false)
})

for (const status of ['confirmed', 'superseded'] as const) {
  test(`submit_plan：${status} 規格重送作廢固定（pinEpoch +1）`, () => {
    expect(clearsPin({ status })).toBe(true)
  })
}
