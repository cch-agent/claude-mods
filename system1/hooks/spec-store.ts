// 規格檔讀寫（自 register.ts 抽出）。跨檔收 `$` 的一律用 function 宣告（mod 引擎限制，見 design.md 第 0 節）。
import type { Spec } from './plan'
import type { PinnedReviewer } from './reviewer-types'

export const SPEC_ID_RE = /^[A-Za-z0-9-]+$/

/** 不信任檔案內容的 id：必須合法且等於檔名（去 .json），否則視為無效。 */
export const parseSpec = (text: string, fileId: string): Spec | null => {
  try {
    const s = JSON.parse(text) as Spec
    return s && s.schema === 1 && typeof s.id === 'string' && SPEC_ID_RE.test(s.id) && s.id === fileId ? s : null
  } catch {
    return null
  }
}

export type State = { root: Promise<string> | undefined; written: { seq: number; id: string; report: string } }

export function getRoot($: any, st: State): Promise<string> {
  return (st.root ??= (async () => {
    try {
      const r = await $.process.run(['git', 'rev-parse', '--show-toplevel'])
      const top = String(r.stdout ?? '').trim()
      if (r.exitCode === 0 && top) return top
    } catch {
      // 退回 cwd
    }
    return $.session.cwd()
  })())
}

// 全域寫入序列：所有「讀 → 改 → 寫」規格檔的段落依序執行，避免過期副本覆蓋別人剛寫的內容。
// 不可包 $.ui.ask 或 execute（等使用者或審查者時不能卡住其他寫入）；不可巢狀呼叫自己。
let specWriteTail: Promise<unknown> = Promise.resolve()
export const withSpecWrite = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = specWriteTail.then(fn, fn)
  specWriteTail = run.catch(() => undefined)
  return run
}

export const specsDir = (root: string) => `${root}/context/specs`

export async function listSpecFiles($: any, root: string) {
  const dir = specsDir(root)
  let entries: { name: string; kind: string }[]
  try {
    entries = await $.fs.list(dir)
  } catch {
    return []
  }
  const out: { name: string; text: string }[] = []
  for (const en of entries) {
    if (en.kind !== 'file' || !en.name.endsWith('.json')) continue
    try {
      out.push({ name: en.name, text: (await $.fs.read(`${dir}/${en.name}`)) as string })
    } catch {
      // 讀不到的略過
    }
  }
  return out
}

export async function readSpec($: any, root: string, id: string): Promise<Spec | null> {
  try {
    return parseSpec((await $.fs.read(`${specsDir(root)}/${id}.json`)) as string, id)
  } catch {
    return null
  }
}

export function writeSpec($: any, root: string, id: string, spec: Spec): Promise<void> {
  return $.fs.write(`${specsDir(root)}/${id}.json`, JSON.stringify({ ...spec, id }, null, 2) + '\n') as Promise<void>
}

/** 回傳去掉 checks.reviewer 的新物件（不改輸入） */
export function resetPin(spec: Spec): Spec {
  const { reviewer: _drop, ...checks } = spec.checks
  return { ...spec, checks }
}

// 固定審查者的「世代」：清除固定時遞增，讓執行中的冷讀不會把過期的選擇寫回
const epochs = new Map<string, number>()
export function bumpPinEpoch(id: string): void {
  epochs.set(id, (epochs.get(id) ?? 0) + 1)
}
export function pinEpoch(id: string): number {
  return epochs.get(id) ?? 0
}

/** checks.reviewer 的形狀檢查（檔案內容不可信）；不合回 undefined */
export function pinShape(v: unknown): PinnedReviewer | undefined {
  const isStr = (x: unknown): x is string => typeof x === 'string'
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined
  const o = v as Record<string, unknown>
  if (!isStr(o.reviewer) || o.reviewer === '' || (o.billing !== 'sub' && o.billing !== 'api')) return undefined
  for (const k of ['model', 'effort']) if (o[k] !== undefined && (!isStr(o[k]) || o[k] === '')) return undefined
  const pin: PinnedReviewer = { reviewer: o.reviewer, billing: o.billing }
  if (o.model !== undefined) pin.model = o.model as string
  if (o.effort !== undefined) pin.effort = o.effort as string
  return pin
}
