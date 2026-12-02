// 指令組裝（純；唯一一份）。
import { CLI } from './reviewer-types'
import type { Choice, CustomCli, Kind, TierValue } from './reviewer-types'

export interface RunFiles { prompt: string; out: string; missingAuth: string }
export interface Invocation {
  argv: string[]
  env?: Record<string, string>
  input?: string
  /** 要寫進 RunFiles.prompt 的內容（只在 file／grok 傳法有值） */
  promptFile?: string
  outputFrom: 'stdout' | 'file'
  applied: TierValue
}

/** sub：['env','-u',A,…]；無→[] */
export function envPrefix(unset: readonly string[]): string[] {
  return unset.length ? ['env', ...unset.flatMap(v => ['-u', v])] : []
}

export const CONCLUSION_AGREE = '結論：同意'
export const CONCLUSION_OBJECT = '結論：仍有意見'

/** cold_read 才附加結論行要求（唯一附加處）；其他 kind 原樣 */
export function buildPrompt(kind: Kind, content: string): string {
  if (kind !== 'cold_read') return content
  return `${content}\n\n---\n請在回覆的最後一行固定寫「${CONCLUSION_AGREE}」或「${CONCLUSION_OBJECT}」，該行之後不得再有其他文字。`
}

const PLACEHOLDER = /\{(model|effort|prompt|prompt_file)\}/g

/**
 * 自訂 CLI 的佔位替換。單次 replace，代入後不再掃描。
 * model／effort 沒有值：含該佔位的元素移除；前一個元素以 `-` 開頭且本身不含佔位則一併移除；argv[0] 永不移除。
 * model、effort 是否「用到」依最終保留的元素計算。
 */
function expand(
  tpl: string[],
  vals: { model?: string; effort?: string; prompt?: string; prompt_file?: string },
): { argv: string[]; model: boolean; effort: boolean } {
  const phs = tpl.map(el => [...el.matchAll(PLACEHOLDER)].map(x => x[1]))
  const drop = new Array<boolean>(tpl.length).fill(false)
  tpl.forEach((_, i) => {
    const m = phs[i]
    const missing = (m.includes('model') && vals.model === undefined) || (m.includes('effort') && vals.effort === undefined)
    if (missing && i > 0) {
      drop[i] = true
      if (i - 1 > 0 && tpl[i - 1].startsWith('-') && phs[i - 1].length === 0) drop[i - 1] = true
    }
  })
  const kept = tpl.map((_, i) => i).filter(i => !drop[i])
  const usedModel = kept.some(i => phs[i].includes('model') && vals.model !== undefined)
  const usedEffort = kept.some(i => phs[i].includes('effort') && vals.effort !== undefined)
  const argv = kept.map(i => tpl[i].replace(PLACEHOLDER, (_m, k: 'model' | 'effort' | 'prompt' | 'prompt_file') => vals[k] ?? ''))
  return { argv, model: usedModel, effort: usedEffort }
}

function pick(model: string | undefined, effort: string | undefined): TierValue {
  const v: TierValue = {}
  if (model !== undefined) v.model = model
  if (effort !== undefined) v.effort = effort
  return v
}

/** custom 不存在或該計費沒有 argv 時 throw（呼叫端應先擋掉） */
export function buildInvocation(c: Choice, custom: CustomCli | undefined, prompt: string, f: RunFiles): Invocation {
  const sub = c.billing === 'sub'
  const pre = (unset: readonly string[]) => (sub ? envPrefix(unset) : [])
  if (c.reviewer === 'codex') {
    const argv = [
      ...pre(CLI.codex.unset), 'codex', 'exec', '-s', 'read-only', '--skip-git-repo-check', '--ephemeral', '-o', f.out,
      ...(c.model !== undefined ? ['-m', c.model] : []),
      ...(c.effort !== undefined ? ['-c', `model_reasoning_effort=${c.effort}`] : []),
      '-',
    ]
    return { argv, input: prompt, outputFrom: 'file', applied: pick(c.model, c.effort) }
  }
  if (c.reviewer === 'grok') {
    const argv = [
      ...pre(CLI.grok.unset), 'grok', '--prompt-file', f.prompt, '--sandbox', 'read-only', '--no-memory', '--disable-web-search', '--no-subagents',
      ...(c.model !== undefined ? ['-m', c.model] : []),
      ...(c.effort !== undefined ? ['--reasoning-effort', c.effort] : []),
    ]
    const inv: Invocation = { argv, promptFile: prompt, outputFrom: 'stdout', applied: pick(c.model, c.effort) }
    if (!sub) inv.env = { GROK_AUTH_PATH: f.missingAuth }
    return inv
  }
  if (c.reviewer === 'gemini') {
    const argv = [
      ...pre(CLI.gemini.unset), 'agy', '--sandbox',
      ...(sub ? [] : ['--settings', '{"modelProvider":"gemini"}']),
      ...(c.model !== undefined ? ['--model', c.model] : []),
      '-p', prompt,
    ]
    return { argv, outputFrom: 'stdout', applied: pick(c.model, undefined) }
  }
  const tpl = custom?.[c.billing]
  if (!custom || !tpl || tpl.length === 0) throw new Error(`自訂審查者 ${c.reviewer} 沒有 ${c.billing} 的 argv`)
  const x = expand(tpl, {
    model: c.model,
    effort: c.effort,
    prompt: custom.prompt === 'arg' ? prompt : undefined,
    prompt_file: custom.prompt === 'file' ? f.prompt : undefined,
  })
  const argv = [...pre(custom.api_key_env ? [custom.api_key_env] : []), ...x.argv]
  const inv: Invocation = {
    argv,
    outputFrom: 'stdout',
    applied: pick(x.model ? c.model : undefined, x.effort ? c.effort : undefined),
  }
  if (custom.prompt === 'stdin') inv.input = prompt
  if (custom.prompt === 'file') inv.promptFile = prompt
  return inv
}
