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
  /** mktemp -d 的上層目錄（預設 /tmp）；測試暫存目錄落在專案之下的防護時用 */
  tmpBase?: string
  /** git rev-parse --show-toplevel 的輸出（預設 ROOT）；測 git root 等於 HOME 時用 */
  gitRoot?: string
  /** fs.stat 失敗：回傳 errno 代碼（如 'EACCES'）就讓呼叫 reject，訊息為「代碼: 路徑」；nth 為該路徑第幾次 stat（從 1 起） */
  statFail?: (path: string, nth: number) => string | undefined
  /** true：fs.stat 帶 resolve 時不回 realPath */
  noRealPath?: boolean
  /** fs.write 失敗：回傳 errno 代碼就讓呼叫 reject，訊息為「代碼: 路徑」 */
  writeFail?: (path: string) => string | undefined
  /** 每次 fs.read 前呼叫（用來在特定時機改檔或中斷） */
  onRead?: (path: string) => void
  /** true：spawn caffeinate 時直接 throw（模擬非 macOS） */
  caffeinateFail?: boolean
  /** http.fetch 的回覆；未給則任何 fetch 都算錯誤（並計數） */
  fetch?: (e: any) => { status: number; text: string } | Promise<{ status: number; text: string }>
}

export type Kit = {
  files: Map<string, string>
  writes: string[]
  /** 每次 fs.write 的路徑與內容 */
  wrote: { path: string; text: string }[]
  removed: string[]
  runs: string[][]
  spawns: SpawnSnapshot[]
  /** caffeinate（防睡眠）spawn 另記，不混入 spawns；stopped 為該程序是否已被停止 */
  caffeinates: { argv: string[]; cwd?: string; stopped: boolean }[]
  spawnAborted: boolean[]
  asked: string[]
  fetches: any[]
  clock: ReturnType<typeof mock.clock>
  /** $.clock.sleep 的毫秒數（測試中立即返回，不等時鐘） */
  sleeps: number[]
  mktemps: string[]
  registered: { tools: any[]; commands: any[]; agents: any[] }
}

const ok = (v: unknown) => ({ value: v }) as never
/** hook 丟錯會被引擎略過；要讓呼叫端收到 errno 只能用 { deny }，訊息帶代碼 */
const errno = (code: string, path: string) => ({ deny: `${code}: ${path}` }) as never

/** 在 `on` 之下搭世界。mktemp -d 依序回 /tmp/s1-1、/tmp/s1-2；rm -rf -- 的目標會從 files 刪除並記錄。 */
export function kit(on: any, o: KitOpts = {}): Kit {
  const k: Kit = {
    files: new Map(Object.entries(o.files ?? {})),
    writes: [],
    wrote: [],
    removed: [],
    runs: [],
    spawns: [],
    caffeinates: [],
    spawnAborted: [],
    asked: [],
    fetches: [],
    // $.clock.sleep 立即返回並記錄毫秒數；after／every 仍由模擬時鐘推進
    clock: mock.clock(((name: string, ...a: unknown[]) =>
      name === 'clock.sleep'
        ? on(name, (_: unknown, e: any) => {
            k.sleeps.push(e.ms)
            return ok(undefined)
          })
        : (on as any)(name, ...a)) as any),
    sleeps: [],
    mktemps: [],
    registered: { tools: [], commands: [], agents: [] },
  }
  if (o.env) mock.env(on, o.env)
  const statCount = new Map<string, number>()
  const isDir = (p: string) => p === ROOT || p === HOME || k.mktemps.includes(p) || [...k.files.keys()].some(f => f.startsWith(p + '/'))

  on('process.run', async (_: unknown, e: any) => {
    const argv: string[] = e.argv
    k.runs.push(argv)
    const a = argv.join(' ')
    if (a === 'git rev-parse --show-toplevel') {
      if (o.git === false) throw new Error('no git')
      return ok({ exitCode: 0, stdout: (o.gitRoot ?? ROOT) + '\n', stderr: '' })
    }
    if (a === 'git rev-parse HEAD') return ok({ exitCode: 0, stdout: 'abc123\n', stderr: '' })
    if (argv[0] === 'mktemp' && argv[1] === '-d') {
      const p = `${o.tmpBase ?? '/tmp'}/s1-${k.mktemps.length + 1}`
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
    if (e.argv[0] === 'caffeinate') {
      if (o.caffeinateFail) throw new Error('ENOENT: caffeinate')
      const c = { argv: [...e.argv], cwd: e.cwd, stopped: false }
      k.caffeinates.push(c)
      await new Promise<void>(res => {
        if (next.signal.aborted) res()
        next.signal.addEventListener('abort', () => res())
      })
      c.stopped = true
      return { value: { code: null, signal: 'SIGTERM' } } as never
    }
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
    o.onRead?.(e.path)
    const t = k.files.get(e.path)
    if (t === undefined) throw new Error('ENOENT')
    return ok(t)
  })
  on('fs.write', (_: unknown, e: any) => {
    const wf = o.writeFail?.(e.path)
    if (wf) return errno(wf, e.path)
    k.files.set(e.path, e.text)
    k.writes.push(e.path)
    k.wrote.push({ path: e.path, text: e.text })
    return ok(undefined)
  })
  on('fs.list', (_: unknown, e: any) => {
    const names = [...k.files.keys()].filter(f => f.startsWith(e.path + '/') && !f.slice(e.path.length + 1).includes('/'))
    return ok(names.map(f => ({ name: f.slice(e.path.length + 1), kind: 'file', size: 1, mtimeMs: 0, isLink: false })))
  })
  on('fs.stat', (_: unknown, e: any) => {
    const p: string = e.path
    const n = (statCount.get(p) ?? 0) + 1
    statCount.set(p, n)
    const sf = o.statFail?.(p, n)
    if (sf) return errno(sf, p)
    const real = o.noRealPath ? {} : { realPath: p }
    if (k.files.has(p)) return ok({ kind: 'file', size: 1, mtimeMs: 0, isLink: false, ...real })
    if (isDir(p)) return ok({ kind: 'dir', size: 0, mtimeMs: 0, isLink: false, ...real })
    return errno('ENOENT', p)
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

// ───────────────────────── run_reviewer 的共用世界（T5 的 run-*.test.ts 使用） ─────────────────────────

export const GLOBAL_FILE = `${HOME}/.claude/reviewer.json`
export const PROJECT_FILE = `${ROOT}/.claude/reviewer.json`
export const AGY_FILE = `${HOME}/.gemini/antigravity-cli/settings.json`
export const SPEC_ID = 'spec1'
export const MYCLI = { mycli: { sub: ['mycli', '-p', '{prompt}'], api: ['mycli', '--api', '{prompt}'], prompt: 'arg', api_key_env: 'MY_KEY' } }
/** 預設審查者輸出：同時滿足 cold_read 的結論行要求 */
export const GOOD_OUT = '意見\n結論：同意'

export type Reply = {
  /** codex 的 -o 檔內容（寫在 io 目錄 /tmp/s1-2/out.txt） */
  out?: string
  stdout?: string
  stderr?: string
  code?: number
  hang?: boolean
  fail?: string
  /** 分片輸出；給了就取代 stdout／stderr */
  chunks?: { stream: 'stdout' | 'stderr'; text: string; delayMs?: number }[]
}
export type World = {
  /** 全域檔內容；字串原樣寫入，其他轉 JSON；不給＝檔案不存在 */
  g?: unknown
  p?: unknown
  agy?: unknown
  env?: Record<string, string>
  /** 這些執行檔 which 找不到 */
  missing?: string[]
  codexIn?: boolean
  grokIn?: boolean
  agyIn?: boolean
  /** 不建立規格檔 */
  noSpec?: boolean
  /** 規格檔的 status（預設 confirmed） */
  status?: string
  /** 規格檔已固定的 checks.reviewer */
  pin?: unknown
  /** 規格檔 checks 的額外欄位（例如已有的 cold_read） */
  checks?: Record<string, unknown>
  /** spawn 開始前等待這個 promise（用來在審查者執行期間插入別的呼叫） */
  gate?: Promise<void>
  gitRoot?: string
  tmpBase?: string
  statFail?: KitOpts['statFail']
  noRealPath?: boolean
  writeFail?: KitOpts['writeFail']
  /** 參數 k 為 setup 回傳的 Kit，可在讀檔時改寫 k.files */
  onRead?: (path: string, k: Kit) => void
  reply?: Reply | ((snap: SpawnSnapshot) => Reply)
  fetch?: KitOpts['fetch']
  caffeinateFail?: boolean
  answer?: KitOpts['answer']
  /** 優先於預設的 process.run 夾具；回 undefined 則走預設 */
  run?: RunFixture
}

const asText = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v))

/** 搭世界並啟動 session。env 一律帶 HOME。 */
export async function setup($: any, on: any, w: World = {}): Promise<Kit> {
  const files: Record<string, string> = {}
  if (w.g !== undefined) files[GLOBAL_FILE] = asText(w.g)
  if (w.p !== undefined) files[PROJECT_FILE] = asText(w.p)
  if (w.agy !== undefined) files[AGY_FILE] = asText(w.agy)
  if (!w.noSpec) {
    files[`${ROOT}/context/specs/${SPEC_ID}.json`] = JSON.stringify({
      schema: 1, id: SPEC_ID, status: w.status ?? 'confirmed', created_at: '2026-01-01T00:00:00.000Z', intent: 'i',
      requirements: [], out_of_scope: [], open_questions: [], checks: { round: 1, revision: 1, agent: 'x', layer2: {}, ...w.checks, ...(w.pin !== undefined ? { reviewer: w.pin } : {}) },
    })
  }
  const k = kit(on, {
    files,
    env: { HOME, ...w.env },
    answer: w.answer,
    tmpBase: w.tmpBase,
    gitRoot: w.gitRoot,
    statFail: w.statFail,
    noRealPath: w.noRealPath,
    writeFail: w.writeFail,
    onRead: w.onRead ? p => w.onRead!(p, k) : undefined,
    fetch: w.fetch,
    caffeinateFail: w.caffeinateFail,
    run: (argv, e) => {
      const own = w.run?.(argv, e)
      if (own) return own
      const a = argv.join(' ')
      if (argv[0] === 'which') return { exitCode: w.missing?.includes(argv[1]) ? 1 : 0, stdout: `/bin/${argv[1]}` }
      if (a.endsWith('codex login status')) return w.codexIn === false ? { exitCode: 1, stdout: 'Not logged in' } : { stdout: 'Logged in using ChatGPT' }
      if (a.endsWith('grok models')) return w.grokIn === false ? { exitCode: 1, stdout: 'none' } : { stdout: 'logged in with x' }
      if (a.endsWith('agy models')) return { exitCode: w.agyIn === false ? 1 : 0 }
      return undefined
    },
    spawn: async snap => {
      await w.gate
      const r = typeof w.reply === 'function' ? w.reply(snap) : (w.reply ?? {})
      const script: SpawnScript = { code: r.code ?? 0, hang: r.hang, fail: r.fail }
      const isCodex = snap.argv.includes('codex')
      const out = 'out' in r ? r.out : GOOD_OUT
      if (out !== undefined && isCodex) script.writeFiles = { [`${w.tmpBase ?? '/tmp'}/s1-2/out.txt`]: out }
      if (r.chunks) script.chunks = r.chunks
      else {
        script.chunks = []
        const so = 'stdout' in r ? r.stdout : isCodex ? '' : GOOD_OUT
        if (so) script.chunks.push({ stream: 'stdout', text: so })
        if (r.stderr) script.chunks.push({ stream: 'stderr', text: r.stderr })
      }
      return script
    },
  })
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: ROOT } as any)
  return k
}

/** 呼叫 run_reviewer，回傳工具文字。任何「內部錯誤」都視為測試失敗，避免空洞通過。 */
export async function run($: any, input: Record<string, unknown> = {}): Promise<string> {
  const r: any = await $.tool.call({
    tool: 'mcp__system1__run_reviewer',
    kind: 'discussion',
    purpose: 'p',
    content: 'C',
    ...input,
  } as any)
  const text = typeof r === 'string' ? r : (r?.result ?? r?.text ?? JSON.stringify(r))
  if (String(text).includes('內部錯誤')) throw new Error(`run_reviewer 內部錯誤：${text}`)
  return String(text)
}

/** 去掉 env -u 前置後的 argv */
export const stripEnv = (argv: string[]): string[] => {
  if (argv[0] !== 'env') return argv
  let i = 1
  while (argv[i] === '-u') i += 2
  return argv.slice(i)
}
export const adjacent = (argv: string[], a: string, b: string) => argv.some((x, i) => x === a && argv[i + 1] === b)
/** 失敗回傳中某審查者的狀態行（「- 名稱：…」） */
export const rowOf = (text: string, name: string) => text.split('\n').find(l => l.startsWith(`- ${name}：`))

export const SPEC_FILE = `${ROOT}/context/specs/${SPEC_ID}.json`
/** 記憶體檔案系統中的規格檔 */
export const specOf = (k: Kit): any => JSON.parse(k.files.get(SPEC_FILE)!)
/** 規格檔寫入次數 */
export const specWrites = (k: Kit): number => k.wrote.filter(w => w.path === SPEC_FILE).length
export const COLD = { kind: 'cold_read', spec_id: SPEC_ID, item_count: 1 }
export const TS_KEY = { TYPESAFE_API_KEY: 'tk' }
/** Jev 回覆 needs_deep_reasoning 機率 n */
export const jev = (n: number): Pick<World, 'fetch'> => ({
  fetch: () => ({ status: 200, text: JSON.stringify({ answers: { needs_deep_reasoning: { noul: n } } }) }),
})
/** 記憶體中全域檔的內容（不存在為 undefined） */
export const globalOf = (k: Kit): any => (k.files.has(GLOBAL_FILE) ? JSON.parse(k.files.get(GLOBAL_FILE)!) : undefined)
/** 寫入 reviewer.json（全域或專案）的次數 */
export const configWrites = (k: Kit): number => k.wrote.filter(w => w.path.endsWith('/.claude/reviewer.json')).length
