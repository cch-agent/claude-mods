// 審查者功能的測試夾具（非 .test.ts，可被各測試檔 import）。
// 提供記憶體內的 fs、可編排的 process.run／spawn、mktemp／rm、http.fetch、ui.ask、env 與 clock。
// 不呼叫真實 codex／grok／agy／TypeSafe。
import { mock } from 'claude-code/testing'

export const ROOT = '/repo'
export const HOME = '/home/u'

export type RunResult = { exitCode?: number; stdout?: string; stderr?: string }
/** 依 argv 回覆 process.run；回 undefined 表示沒有對應夾具（視為退出碼 1） */
export type RunFixture = (argv: string[], e: any) => RunResult | undefined | Promise<RunResult | undefined>

export type SpawnSnapshot = {
  argv: string[]
  cwd?: string
  env?: Record<string, string>
  input?: string
  /** spawn 當下的檔案快照（之後被 rm 也可比對） */
  files: Record<string, string>
}
export type SpawnScript = {
  /** 依序輸出的片段；delayMs 為真實等待（受 10 秒 hook 預算限制） */
  chunks?: { stream: 'stdout' | 'stderr'; text: string; delayMs?: number }[]
  code?: number
  /** 輸出完後不結束，直到 next.signal abort（用來測逾時） */
  hang?: boolean
  /** 啟動時 reject（執行檔不存在） */
  fail?: string
  /** 輸出片段之前先寫檔，例如 codex 的 -o */
  writeFiles?: Record<string, string>
}

export type KitOpts = {
  files?: Record<string, string>
  env?: Record<string, string>
  run?: RunFixture
  spawn?: (snap: SpawnSnapshot) => SpawnScript | Promise<SpawnScript>
  /** $.ui.ask 的回答；'reject' 表示無人可問 */
  answer?: string | 'reject'
  git?: boolean
  /** http.fetch 的回覆；未給則任何 fetch 都算錯誤（並計數） */
  fetch?: (e: any) => { status: number; text: string } | Promise<{ status: number; text: string }>
}

export type Kit = {
  files: Map<string, string>
  writes: string[]
  removed: string[]
  runs: string[][]
  spawns: SpawnSnapshot[]
  spawnAborted: boolean[]
  asked: string[]
  fetches: any[]
  clock: ReturnType<typeof mock.clock>
  mktemps: string[]
  registered: { tools: any[]; commands: any[]; agents: any[] }
}

const ok = (v: unknown) => ({ value: v }) as never

/** 在 `on` 之下搭世界。mktemp -d 依序回 /tmp/s1-1、/tmp/s1-2；rm -rf -- 的目標會從 files 刪除並記錄。 */
export function kit(on: any, o: KitOpts = {}): Kit {
  const k: Kit = {
    files: new Map(Object.entries(o.files ?? {})),
    writes: [],
    removed: [],
    runs: [],
    spawns: [],
    spawnAborted: [],
    asked: [],
    fetches: [],
    clock: mock.clock(on),
    mktemps: [],
    registered: { tools: [], commands: [], agents: [] },
  }
  if (o.env) mock.env(on, o.env)
  const isDir = (p: string) => p === ROOT || p === HOME || k.mktemps.includes(p) || [...k.files.keys()].some(f => f.startsWith(p + '/'))

  on('process.run', async (_: unknown, e: any) => {
    const argv: string[] = e.argv
    k.runs.push(argv)
    const a = argv.join(' ')
    if (a === 'git rev-parse --show-toplevel') {
      if (o.git === false) throw new Error('no git')
      return ok({ exitCode: 0, stdout: ROOT + '\n', stderr: '' })
    }
    if (a === 'git rev-parse HEAD') return ok({ exitCode: 0, stdout: 'abc123\n', stderr: '' })
    if (argv[0] === 'mktemp' && argv[1] === '-d') {
      const p = `/tmp/s1-${k.mktemps.length + 1}`
      k.mktemps.push(p)
      return ok({ exitCode: 0, stdout: p + '\n', stderr: '' })
    }
    if (argv[0] === 'rm' && argv[1] === '-rf' && argv[2] === '--') {
      for (const t of argv.slice(3)) {
        k.removed.push(t)
        for (const f of [...k.files.keys()]) if (f === t || f.startsWith(t + '/')) k.files.delete(f)
      }
      return ok({ exitCode: 0, stdout: '', stderr: '' })
    }
    if (argv[0] === 'printenv' && argv[1]) {
      const v = o.env?.[argv[1]]
      return ok(v === undefined ? { exitCode: 1, stdout: '', stderr: '' } : { exitCode: 0, stdout: v + '\n', stderr: '' })
    }
    const r = await o.run?.(argv, e)
    return ok({ exitCode: r?.exitCode ?? (r ? 0 : 1), stdout: r?.stdout ?? '', stderr: r?.stderr ?? '' })
  })

  on('process.spawn', async function* (_: unknown, e: any, next: any) {
    const snap: SpawnSnapshot = {
      argv: [...e.argv],
      cwd: e.cwd,
      env: e.env,
      input: e.input,
      files: Object.fromEntries(k.files),
    }
    k.spawns.push(snap)
    const idx = k.spawns.length - 1
    k.spawnAborted[idx] = false
    const script = (await o.spawn?.(snap)) ?? {}
    if (script.fail) throw new Error(script.fail)
    for (const [p, t] of Object.entries(script.writeFiles ?? {})) k.files.set(p, t)
    // 等待要與 next.signal race，否則逾時測試每個多花約 2 秒
    const aborted = new Promise<'abort'>(res => {
      if (next.signal.aborted) res('abort')
      next.signal.addEventListener('abort', () => res('abort'))
    })
    const wait = (ms: number) => Promise.race([new Promise<'t'>(r => setTimeout(() => r('t'), ms)), aborted])
    for (const c of script.chunks ?? []) {
      if (c.delayMs && (await wait(c.delayMs)) === 'abort') {
        k.spawnAborted[idx] = true
        return { value: { code: null, signal: 'SIGTERM' } } as never
      }
      yield { stream: c.stream, text: c.text }
    }
    if (script.hang) {
      await aborted
      k.spawnAborted[idx] = true
      return { value: { code: null, signal: 'SIGTERM' } } as never
    }
    return { value: { code: script.code ?? 0, signal: null } } as never
  })

  on('session.cwd', () => ok(ROOT))
  on('fs.read', (_: unknown, e: any) => {
    const t = k.files.get(e.path)
    if (t === undefined) throw new Error('ENOENT')
    return ok(t)
  })
  on('fs.write', (_: unknown, e: any) => {
    k.files.set(e.path, e.text)
    k.writes.push(e.path)
    return ok(undefined)
  })
  on('fs.list', (_: unknown, e: any) => {
    const names = [...k.files.keys()].filter(f => f.startsWith(e.path + '/') && !f.slice(e.path.length + 1).includes('/'))
    return ok(names.map(f => ({ name: f.slice(e.path.length + 1), kind: 'file', size: 1, mtimeMs: 0, isLink: false })))
  })
  on('fs.stat', (_: unknown, e: any) => {
    const p: string = e.path
    if (k.files.has(p)) return ok({ kind: 'file', size: 1, mtimeMs: 0, isLink: false, realPath: p })
    if (isDir(p)) return ok({ kind: 'dir', size: 0, mtimeMs: 0, isLink: false, realPath: p })
    throw new Error('ENOENT')
  })
  on('tool.call', { tool: 'AskUserQuestion' }, async (_: unknown, e: any) => {
    k.asked.push(e.questions[0].question)
    if (o.answer === 'reject') throw new Error('no one to ask')
    return { result: { questions: e.questions, answers: { [e.questions[0].question]: o.answer ?? '同意' } } } as never
  })
  on('http.fetch', async (_: unknown, e: any) => {
    k.fetches.push(e)
    if (!o.fetch) throw new Error('unexpected fetch')
    const r = await o.fetch(e)
    return ok({ status: r.status, ok: r.status >= 200 && r.status < 300, headers: {}, text: r.text })
  })
  on('tool.register', (_: unknown, e: any) => {
    k.registered.tools.push(e)
    return ok({ tool: `mcp__system1__${e.name}` })
  })
  on('command.register', (_: unknown, e: any) => {
    k.registered.commands.push(e)
    return ok(undefined)
  })
  on('agent.register', (_: unknown, e: any) => {
    k.registered.agents.push(e)
    return ok({ agent: `system1:${e.name}` })
  })
  return k
}
