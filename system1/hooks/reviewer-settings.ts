// 讀寫兩層設定（副作用）。收 `$` 的一律用 function 宣告。
import { parseLayer, resolveSettings, type Layer } from './reviewer-config'
import type { Loaded } from './reviewer-types'

export interface Paths { global: string; project: string | undefined }

export async function paths($: any, root: string): Promise<Paths> {
  const home = await $.env.get('HOME')
  if (!home) throw new Error('HOME 取不到')
  const global = `${home}/.claude/reviewer.json`
  const project = `${root}/.claude/reviewer.json`
  return { global, project: project === global ? undefined : project }
}

/** errno 為 ENOENT／ENOTDIR（看 code，退而看訊息）才算路徑不存在 */
export function isMissing(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code
  if (code === 'ENOENT' || code === 'ENOTDIR') return true
  return typeof code !== 'string' && /\b(ENOENT|ENOTDIR)\b/.test(e instanceof Error ? e.message : String(e))
}

/** undefined＝檔案不存在（ENOENT／ENOTDIR）；其他讀不到的情況（如 EACCES）會 throw */
export async function readText($: any, path: string): Promise<string | undefined> {
  try {
    await $.fs.stat(path)
  } catch (e) {
    if (isMissing(e)) return undefined
    throw e
  }
  return String(await $.fs.read(path))
}

async function layerAt($: any, path: string | undefined, which: '全域檔' | '專案檔'): Promise<Layer> {
  if (path === undefined) return { ok: true, raw: {} }
  try {
    return parseLayer(await readText($, path), path, which)
  } catch (e) {
    return { ok: false, error: `${which} ${path} 讀不到：${e instanceof Error ? e.message : String(e)}` }
  }
}

export async function readLayers($: any, p: Paths): Promise<{ global: Layer; project: Layer }> {
  const [global, project] = await Promise.all([layerAt($, p.global, '全域檔'), layerAt($, p.project, '專案檔')])
  return { global, project }
}

export async function loadSettings($: any, root: string): Promise<Loaded> {
  const p = await paths($, root)
  const l = await readLayers($, p)
  if (!l.global.ok) return { ok: false, error: l.global.error }
  if (!l.project.ok) return { ok: false, error: l.project.error }
  return resolveSettings(l.global.raw, l.project.raw, p)
}

// 全域檔寫入序列：不與規格寫入序列巢狀
let configWriteTail: Promise<unknown> = Promise.resolve()
const withConfigWrite = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = configWriteTail.then(fn, fn)
  configWriteTail = run.catch(() => undefined)
  return run
}

async function doUpdate(
  $: any,
  path: string,
  which: '全域檔' | '專案檔',
  f: (raw: Record<string, unknown>) => Record<string, unknown>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  // 最終重讀；壞掉就不寫，避免覆蓋 tiers、custom
  const layer = await layerAt($, path, which)
  if (!layer.ok) return { ok: false, error: layer.error }
  try {
    await $.fs.write(path, JSON.stringify(f(layer.raw), null, 2) + '\n')
    return { ok: true }
  } catch (e) {
    return { ok: false, error: `${which} ${path} 寫入失敗：${e instanceof Error ? e.message : String(e)}` }
  }
}

export function updateLayer(
  $: any,
  path: string,
  which: '全域檔' | '專案檔',
  f: (raw: Record<string, unknown>) => Record<string, unknown>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return withConfigWrite(() => doUpdate($, path, which, f))
}
