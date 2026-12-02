// run_reviewer 主流程（design.md 第 4 節）。收 `$` 的一律用 function 宣告。
// T6 之後要接線：步驟 2 的固定／併發、步驟 4 的 chooseReviewer（取代下方 chooseSimple）、步驟 6 的 consent、步驟 10 的 persistPin。
import { buildInvocation, buildPrompt } from './reviewer-cli'
import { formatFailure, formatInputError, formatSuccess, judge } from './reviewer-result'
import { execute } from './reviewer-run'
import { loadSettings } from './reviewer-settings'
import { allStatuses, readSecrets, statusOf } from './reviewer-status'
import { pickTier } from './reviewer-tier'
import { KINDS, type Choice, type Kind, type RunInput, type Settings } from './reviewer-types'
import { SPEC_ID_RE, readSpec } from './spec-store'

export const RUN_DESCRIPTION =
  '請外部審查者（依設定為 Codex、Grok、Gemini 或自訂 CLI）審閱內容並回傳意見。需要外部審查者意見時呼叫 run_reviewer。' +
  'kind 為 cold_read 時用於規格冷讀（須帶 spec_id 與 item_count，結論行為「結論：同意」或「結論：仍有意見」）；' +
  '架構討論用 discussion；臨時 code review 用 code_review。content 為內嵌的完整內容，審查者不會讀 repo。' +
  '失敗時回傳原因與各審查者的可用狀態。'

export const RUN_SCHEMA = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['cold_read', 'discussion', 'code_review'], description: '審查類型' },
    purpose: { type: 'string', description: '一句話說明這次審查的目的' },
    content: { type: 'string', description: '內嵌的完整內容（審查者不讀 repo）' },
    spec_id: { type: 'string', description: 'kind 為 cold_read 時必填：被冷讀的規格 id' },
    item_count: { type: 'integer', description: 'kind 為 cold_read 時必填：規格條目數' },
    reviewer: { type: 'string', description: '只供冷讀第 1 輪改選：審查者名稱；須與 billing 一起帶' },
    billing: { type: 'string', enum: ['sub', 'api'], description: '只供冷讀第 1 輪改選：計費方式；須與 reviewer 一起帶' },
  },
  required: ['kind', 'purpose', 'content'],
}

const isStr = (v: unknown): v is string => typeof v === 'string'

/** 步驟 1：驗輸入。reviewer／billing 只供冷讀改選（改選本身由 T6 接線） */
function parseInput(e: any): { ok: true; input: RunInput } | { ok: false; reason: string } {
  const no = (reason: string) => ({ ok: false as const, reason })
  if (!(KINDS as readonly string[]).includes(e.kind)) return no('kind 須為 cold_read、discussion 或 code_review')
  if (!isStr(e.purpose)) return no('缺少 purpose')
  if (!isStr(e.content)) return no('缺少 content')
  const input: RunInput = { kind: e.kind as Kind, purpose: e.purpose, content: e.content }
  if (input.kind === 'cold_read') {
    if (!isStr(e.spec_id) || !SPEC_ID_RE.test(e.spec_id)) return no('cold_read 須帶合法的 spec_id')
    if (!Number.isInteger(e.item_count) || e.item_count < 0) return no('cold_read 須帶 item_count（0 以上的整數）')
    input.spec_id = e.spec_id
    input.item_count = e.item_count
  } else if (e.reviewer !== undefined || e.billing !== undefined) {
    return no('reviewer、billing 只供 cold_read 第 1 輪改選')
  }
  if ((e.reviewer === undefined) !== (e.billing === undefined)) return no('改選須同時帶 reviewer 與 billing')
  if (e.billing !== undefined && e.billing !== 'sub' && e.billing !== 'api') return no('billing 須為 sub 或 api')
  if (e.reviewer !== undefined) {
    if (!isStr(e.reviewer)) return no('reviewer 須為字串')
    input.reviewer = e.reviewer
    input.billing = e.billing
  }
  return { ok: true, input }
}

/** 步驟 4（T5 版）：只讀設定。改選與固定由 T6 的 chooseReviewer 接手 */
function chooseSimple(input: RunInput, s: Settings): { ok: true; choice: Choice } | { ok: false; reason: string } {
  if (input.reviewer !== undefined) return { ok: false, reason: '尚未支援改選審查者' }
  const choice: Choice = { reviewer: s.reviewer, billing: s.billing, source: 'settings' }
  if (s.model !== undefined) choice.model = s.model
  return { ok: true, choice }
}

export async function runReviewer($: any, e: any, signal: AbortSignal, root: string): Promise<string> {
  const parsed = parseInput(e)
  if (!parsed.ok) return formatInputError(parsed.reason)
  const input = parsed.input

  if (input.kind === 'cold_read' && !(await readSpec($, root, input.spec_id!))) {
    return formatInputError(`找不到規格 ${input.spec_id}`)
  }

  let loaded
  try {
    loaded = await loadSettings($, root)
  } catch (err) {
    return formatInputError(`無法讀取設定：${err instanceof Error ? err.message : String(err)}`)
  }
  if (!loaded.ok) return formatInputError(loaded.error)
  const settings = loaded.settings

  const chosen = chooseSimple(input, settings)
  if (!chosen.ok) return formatInputError(chosen.reason)
  let choice = chosen.choice

  const fail = async (reason: string, tailText = '') =>
    formatFailure(reason, tailText, await allStatuses($, settings))

  // 步驟 5：靜態檢查（自訂已不存在、該計費沒有 argv）
  const custom = Object.hasOwn(settings.custom, choice.reviewer) ? settings.custom[choice.reviewer] : undefined
  const builtin = ['codex', 'grok', 'gemini'].includes(choice.reviewer)
  if (!builtin) {
    if (!custom) return fail(`自訂審查者 ${choice.reviewer} 已不存在`)
    if (!custom[choice.billing]?.length) return fail(`自訂審查者 ${choice.reviewer} 不支援 ${choice.billing} 計費`)
  }

  // 步驟 6（T5 版）：設定來源的 api 在專案層生效而專案尚未核准 → 不詢問、不執行（詢問與寫入核准由 T6 的 consent 接手）
  if (choice.billing === 'api' && settings.projectEffective && !settings.approved.includes(root)) {
    return fail('專案層設定使用 api 計費，但此專案尚未核准')
  }

  // 步驟 7：可用狀態
  const verdict = (await statusOf($, choice.reviewer, settings))[choice.billing]
  if (!verdict.ok) return fail(`${choice.reviewer} 的 ${choice.billing} 不可用：${verdict.reason}`)

  // 步驟 8：沒有 model 才問 Jev 檔位
  if (choice.source !== 'pinned' && choice.model === undefined) {
    const tier = await pickTier($, choice.reviewer, settings, {
      kind: input.kind,
      purpose: input.purpose,
      item_count: input.item_count ?? 0,
      content_length: input.content.length,
    })
    choice = { ...choice, ...tier }
  }

  // 步驟 9：執行並判定
  const secrets = await readSecrets($, settings)
  const prompt = buildPrompt(input.kind, input.content)
  const r = await execute($, root, f => buildInvocation(choice, custom, prompt, f), signal, secrets)
  if (!r.ok) return fail(r.reason, r.tail)
  const v = judge(input.kind, r.output)
  if (!v.ok) return fail(v.reason, r.output.slice(-2000))

  return formatSuccess(choice, r.applied, r.output)
}
