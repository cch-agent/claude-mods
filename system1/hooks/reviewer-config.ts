// 設定解析與驗證（純）。專案檔只看 reviewer、billing、model；custom、tiers、approved 只認全域檔。
import { BUILTINS, isBuiltin, type Billing, type CustomCli, type Loaded, type Tiers } from './reviewer-types'

export type Layer = { ok: true; raw: Record<string, unknown> } | { ok: false; error: string }
type Which = '全域檔' | '專案檔'
type Paths = { global: string; project: string | undefined }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''
const PLACEHOLDER = /\{(model|effort|prompt|prompt_file)\}/
const KEY_ENV = /^[A-Za-z_]\w*$/

export function parseLayer(text: string | undefined, path: string, which: Which): Layer {
  if (text === undefined) return { ok: true, raw: {} }
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return { ok: false, error: `${which} ${path} 不是合法的 JSON，請修正後再試。` }
  }
  if (!isObj(v)) return { ok: false, error: `${which} ${path} 不是合法的 JSON 物件，請修正後再試。` }
  return { ok: true, raw: v }
}

class Bad extends Error {}
const bad = (which: Which, path: string, key: string, why: string): never => {
  throw new Bad(`${which} ${path} 的 ${key} 不合法：${why}`)
}

function checkArgv(which: Which, path: string, key: string, v: unknown): string[] {
  if (!Array.isArray(v) || v.length === 0 || !v.every(nonEmpty)) return bad(which, path, key, '須為非空字串陣列')
  const a = v as string[]
  if (a[0].includes('=') || a[0].startsWith('-') || PLACEHOLDER.test(a[0])) {
    return bad(which, path, key, 'argv[0] 不可含 =、不可以 - 開頭、不可含佔位')
  }
  return a
}

function checkCustom(path: string, raw: unknown): Record<string, CustomCli> {
  if (raw === undefined) return {}
  if (!isObj(raw)) return bad('全域檔', path, 'custom', '須為物件')
  const out: Record<string, CustomCli> = {}
  for (const [name, c] of Object.entries(raw)) {
    const k = `custom.${name}`
    if (isBuiltin(name)) bad('全域檔', path, k, '名稱不可與內建的 codex、grok、gemini 相同')
    if (!isObj(c)) bad('全域檔', path, k, '須為物件')
    const o = c as Record<string, unknown>
    const prompt = o.prompt
    if (prompt !== 'stdin' && prompt !== 'arg' && prompt !== 'file') bad('全域檔', path, `${k}.prompt`, '須為 stdin、arg 或 file')
    const cli: CustomCli = { prompt: prompt as CustomCli['prompt'] }
    for (const b of ['sub', 'api'] as const) {
      if (o[b] === undefined) continue
      const argv = checkArgv('全域檔', path, `${k}.${b}`, o[b])
      const need = prompt === 'arg' ? '{prompt}' : prompt === 'file' ? '{prompt_file}' : undefined
      if (need && !argv.some(x => x.includes(need))) bad('全域檔', path, `${k}.${b}`, `prompt 為 ${String(prompt)} 時 argv 須含 ${need}`)
      cli[b] = argv
    }
    if (o.api_key_env !== undefined) {
      if (typeof o.api_key_env !== 'string' || !KEY_ENV.test(o.api_key_env)) bad('全域檔', path, `${k}.api_key_env`, '須為環境變數名稱')
      cli.api_key_env = o.api_key_env as string
    }
    out[name] = cli
  }
  return out
}

function checkTiers(path: string, raw: unknown): Record<string, Tiers> {
  if (raw === undefined) return {}
  if (!isObj(raw)) return bad('全域檔', path, 'tiers', '須為物件')
  const out: Record<string, Tiers> = {}
  for (const [name, t] of Object.entries(raw)) {
    if (!isObj(t)) bad('全域檔', path, `tiers.${name}`, '須為物件')
    const tt: Tiers = {}
    for (const [slot, v] of Object.entries(t as Record<string, unknown>)) {
      if (slot !== 'fast' && slot !== 'deep') bad('全域檔', path, `tiers.${name}.${slot}`, '只能是 fast 或 deep')
      if (!isObj(v)) bad('全域檔', path, `tiers.${name}.${slot}`, '須為物件')
      const val: { model?: string; effort?: string } = {}
      for (const f of ['model', 'effort'] as const) {
        const x = (v as Record<string, unknown>)[f]
        if (x === undefined) continue
        if (!nonEmpty(x)) bad('全域檔', path, `tiers.${name}.${slot}.${f}`, '須為非空字串')
        val[f] = x as string
      }
      tt[slot as 'fast' | 'deep'] = val
    }
    out[name] = tt
  }
  return out
}

/** 驗證＋合併；唯一一份 */
export function resolveSettings(globalRaw: Record<string, unknown>, projectRaw: Record<string, unknown>, paths: Paths): Loaded {
  try {
    const gp = paths.global
    const pp = paths.project ?? paths.global
    const custom = checkCustom(gp, globalRaw.custom)
    const tiers = checkTiers(gp, globalRaw.tiers)
    let approved: string[] = []
    if (globalRaw.approved_api_projects !== undefined) {
      const a = globalRaw.approved_api_projects
      if (!Array.isArray(a) || !a.every(x => typeof x === 'string')) bad('全域檔', gp, 'approved_api_projects', '須為字串陣列')
      approved = a as string[]
    }
    const known = (n: string) => isBuiltin(n) || Object.hasOwn(custom, n)
    const layer = (raw: Record<string, unknown>, which: Which, path: string) => {
      const r: { reviewer?: string; billing?: Billing; model?: string } = {}
      if (raw.reviewer !== undefined) {
        if (!nonEmpty(raw.reviewer) || !known(raw.reviewer)) {
          bad(which, path, 'reviewer', `須為 ${[...BUILTINS, ...Object.keys(custom)].join('、')} 之一`)
        }
        r.reviewer = raw.reviewer as string
      }
      if (raw.billing !== undefined) {
        if (raw.billing !== 'sub' && raw.billing !== 'api') bad(which, path, 'billing', '須為 sub 或 api')
        r.billing = raw.billing as Billing
      }
      if (raw.model !== undefined) {
        if (!nonEmpty(raw.model)) bad(which, path, 'model', '須為非空字串')
        r.model = raw.model as string
      }
      return r
    }
    const g = layer(globalRaw, '全域檔', gp)
    const p = paths.project === undefined ? {} : layer(projectRaw, '專案檔', pp)
    const projectEffective = p.reviewer !== undefined || p.billing !== undefined || p.model !== undefined
    return {
      ok: true,
      settings: {
        reviewer: p.reviewer ?? g.reviewer ?? 'codex',
        billing: p.billing ?? g.billing ?? 'sub',
        // 專案檔寫了 reviewer 而沒寫 model 時，不沿用全域的 model
        model: p.reviewer !== undefined ? p.model : (p.model ?? g.model),
        projectEffective,
        custom,
        tiers,
        approved,
      },
    }
  } catch (e) {
    if (e instanceof Bad) return { ok: false, error: e.message }
    throw e
  }
}

export function parseArgs(
  args: string,
): { show: true } | { show: false; reviewer: string; billing: string; model?: string; project: boolean } | { error: string } {
  const toks = args.split(/\s+/).filter(Boolean)
  if (toks.length === 0) return { show: true }
  const project = toks.includes('--project')
  const pos = toks.filter(t => t !== '--project')
  const unknownFlag = pos.find(t => t.startsWith('--'))
  if (unknownFlag) return { error: `不認得的選項 ${unknownFlag}。用法：/reviewer <家> <sub|api> [model] [--project]` }
  if (pos.length < 2 || pos.length > 3) return { error: '用法：/reviewer <家> <sub|api> [model] [--project]' }
  const [reviewer, billing, model] = pos
  return { show: false, reviewer, billing, ...(model !== undefined ? { model } : {}), project }
}

/** 容忍其他鍵與其他自訂項不合法：只留各自完整合法的自訂 CLI */
export function validCustom(path: string, globalRaw: Record<string, unknown>): Record<string, CustomCli> {
  const out: Record<string, CustomCli> = {}
  if (!isObj(globalRaw.custom)) return out
  for (const [name, c] of Object.entries(globalRaw.custom)) {
    try {
      Object.assign(out, checkCustom(path, { [name]: c }))
    } catch (e) {
      if (!(e instanceof Bad)) throw e
    }
  }
  return out
}

/** 容忍其他鍵不合法，只取 custom 的名稱 */
export function customNames(globalRaw: Record<string, unknown>): string[] {
  return isObj(globalRaw.custom) ? Object.keys(globalRaw.custom) : []
}

export function applyChoice(raw: Record<string, unknown>, reviewer: string, billing: Billing, model?: string): Record<string, unknown> {
  const out: Record<string, unknown> = { ...raw, reviewer, billing }
  if (model === undefined) delete out.model
  else out.model = model
  return out
}

/** 只動 approved_api_projects；輸入只能是全域檔的 raw */
export function addApproved(globalRaw: Record<string, unknown>, root: string): Record<string, unknown> {
  const cur = Array.isArray(globalRaw.approved_api_projects) ? (globalRaw.approved_api_projects as unknown[]) : []
  return { ...globalRaw, approved_api_projects: cur.includes(root) ? cur : [...cur, root] }
}
