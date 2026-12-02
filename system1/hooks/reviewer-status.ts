// 可用狀態（副作用；唯一一份）。收 `$` 的一律用 function 宣告。
import { envPrefix } from './reviewer-cli'
import { isMissing } from './reviewer-settings'
import { BUILTINS, CLI, isBuiltin, type Builtin, type Settings, type Status, type StatusTable, type Verdict } from './reviewer-types'

const ok: Verdict = { ok: true }
const no = (reason: string): Verdict => ({ ok: false, reason })

/** 已知名稱走字面 env.get（引擎只收字面），其餘走 printenv */
export async function readKey($: any, name: string): Promise<string | undefined> {
  let v: string | undefined
  if (name === 'CODEX_API_KEY') v = await $.env.get('CODEX_API_KEY')
  else if (name === 'OPENAI_API_KEY') v = await $.env.get('OPENAI_API_KEY')
  else if (name === 'XAI_API_KEY') v = await $.env.get('XAI_API_KEY')
  else if (name === 'GROK_CODE_XAI_API_KEY') v = await $.env.get('GROK_CODE_XAI_API_KEY')
  else if (name === 'GEMINI_API_KEY') v = await $.env.get('GEMINI_API_KEY')
  else {
    try {
      const r = await $.process.run(['printenv', name], { cwd: '/', timeoutMs: 15000 })
      if (r.exitCode !== 0) return undefined
      v = String(r.stdout ?? '').replace(/\n$/, '')
    } catch {
      return undefined
    }
  }
  return v ? v : undefined
}

async function exists($: any, exe: string): Promise<boolean> {
  try {
    return (await $.process.run(['which', exe], { cwd: '/', timeoutMs: 15000 })).exitCode === 0
  } catch {
    return false
  }
}

async function keyVerdict($: any, envName: string): Promise<Verdict> {
  return (await readKey($, envName)) ? ok : no(`缺 ${envName}`)
}

/** agy settings.json：不存在→略過；讀不到或解析失敗→sub 不可用（避免誤計費） */
async function agySettings($: any): Promise<Verdict> {
  const home = await $.env.get('HOME')
  if (!home) return ok
  const path = `${home}/.gemini/antigravity-cli/settings.json`
  const why = (e: unknown) => (e instanceof Error ? e.message : String(e))
  let text: string
  try {
    await $.fs.stat(path)
    text = String(await $.fs.read(path))
  } catch (e) {
    return isMissing(e) ? ok : no(`agy settings.json 讀不到（${why(e)}）`)
  }
  try {
    const j = JSON.parse(text)
    if (j && typeof j === 'object' && j.modelProvider === 'gemini') return no('agy modelProvider 為 gemini')
    return ok
  } catch {
    return no('agy settings.json 無法解析')
  }
}

async function builtinSub($: any, name: Builtin): Promise<Verdict> {
  const info = CLI[name]
  if (name === 'gemini') {
    const s = await agySettings($)
    if (!s.ok) return s
  }
  // 登入探測可能撞上憑證換新（真機：grok 憑證過期時第一次回未登入、背景約 0.7 秒換好），
  // 所以未登入時等 1500ms 再探測一次，以第二次為準。例外（含逾時）不重試。
  // 「失敗不自動重試」指審查執行本身，不含這裡的登入探測。
  const probe = async (): Promise<boolean> => {
    const r = await $.process.run([...envPrefix(info.unset), ...info.probe], { cwd: '/', timeoutMs: 15000 })
    return info.loggedIn({ exitCode: r.exitCode ?? 1, stdout: String(r.stdout ?? ''), stderr: String(r.stderr ?? '') })
  }
  try {
    if (await probe()) return ok
    await $.clock.sleep(1500)
    return (await probe()) ? ok : no('未登入')
  } catch (e) {
    return no(`未登入（探測失敗：${e instanceof Error ? e.message : String(e)}）`)
  }
}

export async function statusOf($: any, name: string, s: Pick<Settings, 'custom'>): Promise<Status> {
  if (isBuiltin(name)) {
    const info = CLI[name]
    if (!(await exists($, info.exe))) return { sub: no('未安裝'), api: no('未安裝') }
    const [sub, api] = await Promise.all([builtinSub($, name), keyVerdict($, info.keyEnv)])
    return { sub, api }
  }
  const c = Object.hasOwn(s.custom, name) ? s.custom[name] : undefined
  if (!c) return { sub: no('未安裝'), api: no('未安裝') }
  const one = async (argv: string[] | undefined): Promise<boolean | undefined> => (argv ? exists($, argv[0]) : undefined)
  const [se, ae] = await Promise.all([one(c.sub), one(c.api)])
  const sub: Verdict = se === undefined ? no('不支援此計費') : se ? ok : no('未安裝')
  let api: Verdict
  if (ae === undefined) api = no('不支援此計費')
  else if (!ae) api = no('未安裝')
  else if (!c.api_key_env) api = no('未設定 api_key_env')
  else api = await keyVerdict($, c.api_key_env)
  return { sub, api }
}

export async function allStatuses($: any, s: Pick<Settings, 'custom'>): Promise<StatusTable> {
  const names = [...BUILTINS, ...Object.keys(s.custom)]
  return Promise.all(names.map(async name => ({ name, status: await statusOf($, name, s) })))
}

/** 遮蔽用：所有內建變數與自訂 api_key_env 的非空值 */
export async function readSecrets($: any, s: Pick<Settings, 'custom'>): Promise<string[]> {
  const names = new Set<string>(BUILTINS.flatMap(b => [CLI[b].keyEnv, ...CLI[b].unset]))
  for (const c of Object.values(s.custom)) if (c.api_key_env) names.add(c.api_key_env)
  const vals = await Promise.all([...names].map(n => readKey($, n)))
  return [...new Set(vals.filter((v): v is string => !!v))]
}

const fmt = (label: string, v: Verdict) => (v.ok ? `${label} 可用` : `${label} 不可用（${v.reason}）`)

export function formatTable(t: StatusTable): string {
  return t.map(r => `- ${r.name}：${fmt('sub', r.status.sub)}、${fmt('api', r.status.api)}`).join('\n')
}
