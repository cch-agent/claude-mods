// run_reviewer 主流程（design.md 第 4 節）。收 `$` 的一律用 function 宣告。
import { buildInvocation, buildPrompt } from './reviewer-cli'
import { formatFailure, formatInputError, formatSuccess, judge } from './reviewer-result'
import { execute } from './reviewer-run'
import { loadSettings } from './reviewer-settings'
import { allStatuses, readSecrets, statusOf } from './reviewer-status'
import { pickTier } from './reviewer-tier'
import { chooseReviewer, consent, persistPin } from './reviewer-select'
import { KINDS, type Kind, type PinnedReviewer, type RunInput } from './reviewer-types'
import { SPEC_ID_RE, pinEpoch, readSpec } from './spec-store'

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

/** 步驟 2：checks.reviewer 的形狀檢查（檔案內容不可信） */
function pinShape(v: unknown): PinnedReviewer | undefined {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined
  const o = v as Record<string, unknown>
  if (!isStr(o.reviewer) || o.reviewer === '' || (o.billing !== 'sub' && o.billing !== 'api')) return undefined
  for (const k of ['model', 'effort']) if (o[k] !== undefined && (!isStr(o[k]) || o[k] === '')) return undefined
  const pin: PinnedReviewer = { reviewer: o.reviewer, billing: o.billing }
  if (o.model !== undefined) pin.model = o.model as string
  if (o.effort !== undefined) pin.effort = o.effort as string
  return pin
}

// 同一規格同時只允許一個 cold_read 在跑
const coldRunning = new Set<string>()

export async function runReviewer($: any, e: any, signal: AbortSignal, root: string): Promise<string> {
  const parsed = parseInput(e)
  if (!parsed.ok) return formatInputError(parsed.reason)
  const input = parsed.input
  if (input.kind !== 'cold_read') return runCore($, input, undefined, 0, signal, root)

  // 步驟 2：讀規格、取固定、記下 epoch；同規格已有冷讀在跑則拒絕
  const id = input.spec_id!
  const spec = await readSpec($, root, id)
  if (!spec) return formatInputError(`找不到規格 ${id}`)
  let pinned: PinnedReviewer | undefined
  if (spec.checks.reviewer !== undefined) {
    pinned = pinShape(spec.checks.reviewer)
    if (!pinned) return formatInputError(`規格 ${id} 的 checks.reviewer 格式不合，無法使用`)
  }
  if (pinned && input.reviewer !== undefined) return formatInputError('此規格已固定審查者，不可改選')
  const epoch = pinEpoch(id)
  if (coldRunning.has(id)) return formatInputError(`規格 ${id} 已有冷讀正在執行`)
  coldRunning.add(id)
  try {
    return await runCore($, input, pinned, epoch, signal, root)
  } finally {
    coldRunning.delete(id)
  }
}

async function runCore($: any, input: RunInput, pinned: PinnedReviewer | undefined, epoch: number, signal: AbortSignal, root: string): Promise<string> {
  let loaded
  try {
    loaded = await loadSettings($, root)
  } catch (err) {
    return formatInputError(`無法讀取設定：${err instanceof Error ? err.message : String(err)}`)
  }
  if (!loaded.ok) return formatInputError(loaded.error)
  const settings = loaded.settings

  const chosen = chooseReviewer(input, pinned, settings)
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

  // 步驟 6：詢問（固定與訂閱不問；改選＋api 一律問；設定＋api 且專案層生效而未核准才問）
  const agreed = await consent($, root, choice, settings)
  if (!agreed.ok) return fail(agreed.reason)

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

  // 步驟 10：第 1 輪冷讀成功才固定；固定的是實際帶出的 model／effort
  if (input.kind === 'cold_read' && pinned === undefined) {
    const pin: PinnedReviewer = { reviewer: choice.reviewer, billing: choice.billing }
    if (r.applied.model !== undefined) pin.model = r.applied.model
    if (r.applied.effort !== undefined) pin.effort = r.applied.effort
    const saved = await persistPin($, root, input.spec_id!, epoch, pin)
    if (!saved.ok) return formatFailure(`未能固定審查者（${saved.reason}）`, r.output, undefined)
  }

  return formatSuccess(choice, r.applied, r.output)
}
