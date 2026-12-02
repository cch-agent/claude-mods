// 唯一執行函式（spawn、30 分鐘逾時、暫存目錄、輸出遮蔽）。不知道 codex／grok 名稱。
import { maskSecrets, tail } from './reviewer-result'
import { TIMEOUT_MS } from './reviewer-types'
import type { Invocation, RunFiles } from './reviewer-cli'
import type { TierValue } from './reviewer-types'

export type Exec = { ok: true; output: string; code: 0 } | { ok: false; reason: string; tail: string }

const STDERR_KEEP = 64 * 1024

async function mktemp($: any): Promise<string> {
  const r = await $.process.run(['mktemp', '-d'], { cwd: '/', timeoutMs: 15000 })
  const p = String(r.stdout ?? '').replace(/\n$/, '')
  if (r.exitCode !== 0 || !p.startsWith('/')) throw new Error('無法建立暫存目錄')
  return p
}

async function realOf($: any, p: string): Promise<string> {
  const st = await $.fs.stat(p, { resolve: true }).catch(() => undefined)
  return String(st?.realPath ?? p)
}

function under(dir: string, root: string): boolean {
  const d = dir.toLowerCase()
  const r = root.toLowerCase().replace(/\/+$/, '')
  return d === r || d.startsWith(r + '/')
}

async function cleanup($: any, dirs: string[]): Promise<void> {
  if (dirs.length === 0) return
  try {
    await $.process.run(['rm', '-rf', '--', ...dirs], { cwd: '/', timeoutMs: 15000 })
  } catch {
    // 殘留由系統清理
  }
}

/**
 * secrets 為要遮蔽的值（T5 以 readSecrets 取得）；輸出、失敗原因、末段一律先遮蔽。
 * 回傳的 applied 為實際帶出的 model／effort。
 */
export async function execute(
  $: any,
  root: string,
  build: (f: RunFiles) => Invocation,
  signal: AbortSignal,
  secrets: string[] = [],
): Promise<Exec & { applied: TierValue }> {
  const mask = (t: string) => maskSecrets(t, secrets)
  const fail = (reason: string, text: string, applied: TierValue): Exec & { applied: TierValue } => ({
    ok: false,
    reason: mask(reason),
    tail: tail(mask(text)),
    applied,
  })
  if (signal.aborted) return fail('呼叫已中斷', '', {})

  const dirs: string[] = []
  let timer: { cancel: () => void } | undefined
  let onAbort: (() => void) | undefined
  let applied: TierValue = {}
  try {
    let work: string
    let io: string
    try {
      work = await mktemp($)
      dirs.push(work)
      io = await mktemp($)
      dirs.push(io)
    } catch (e) {
      return fail(e instanceof Error ? e.message : '無法建立暫存目錄', '', {})
    }
    const rootReal = await realOf($, root)
    for (const d of [work, io]) {
      if (under(await realOf($, d), rootReal)) return fail('暫存目錄位於專案目錄之下，已中止', '', {})
    }

    const files: RunFiles = { prompt: `${io}/prompt.md`, out: `${io}/out.txt`, missingAuth: `${io}/no-auth.json` }
    let inv: Invocation
    try {
      inv = build(files)
    } catch (e) {
      return fail(e instanceof Error ? e.message : '無法組出指令', '', {})
    }
    applied = inv.applied
    if (inv.promptFile !== undefined) await $.fs.write(files.prompt, inv.promptFile)

    const readOut = async () => (inv.outputFrom === 'file' ? String(await Promise.resolve($.fs.read(files.out)).catch(() => '')) : '')

    let stdout = ''
    let stderr = ''
    const it = $.process.spawn({ argv: inv.argv, cwd: work, env: inv.env, input: inv.input })
    const dead = new Promise<'timeout' | 'abort'>(res => {
      timer = $.clock.after(TIMEOUT_MS, () => res('timeout'))
      onAbort = () => res('abort')
      if (signal.aborted) res('abort')
      else signal.addEventListener('abort', onAbort)
    })
    const stop = () => {
      void Promise.resolve(it.return(undefined)).catch(() => {})
    }
    const combined = async () => [stdout, stderr, await readOut()].filter(x => x !== '').join('\n')

    for (;;) {
      const p = it.next()
      p.catch(() => {})
      let r: any
      try {
        r = await Promise.race([p, dead])
      } catch (e) {
        if (signal.aborted) return fail('呼叫已中斷', await combined(), applied)
        return fail(`無法執行：${e instanceof Error ? e.message : String(e)}`, await combined(), applied)
      }
      if (r === 'timeout') {
        stop()
        return fail('逾時 30 分鐘', await combined(), applied)
      }
      if (r === 'abort') {
        stop()
        return fail('呼叫已中斷', await combined(), applied)
      }
      if (r.done) {
        const { code, signal: sig } = r.value ?? { code: null, signal: null }
        if (code !== 0 || sig) {
          return fail(sig ? `被信號 ${sig} 結束` : `退出碼 ${code}`, await combined(), applied)
        }
        const out = inv.outputFrom === 'file' ? await readOut() : stdout
        return { ok: true, output: mask(out), code: 0, applied }
      }
      if (r.value.stream === 'stderr') stderr = (stderr + r.value.text).slice(-STDERR_KEEP)
      else stdout += r.value.text
    }
  } finally {
    timer?.cancel()
    if (onAbort) signal.removeEventListener('abort', onAbort)
    await cleanup($, dirs)
  }
}
