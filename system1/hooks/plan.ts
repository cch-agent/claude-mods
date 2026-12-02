// 第 2 階段：grilling 收尾拆題 → 規格檔。本檔全為純函式，不依賴 `$`，方便單元測試。

export type VerifyBy = 'test' | 'diff' | 'agent'
export interface Requirement { id: string; text: string; verify_by: VerifyBy }
export interface OpenQuestion { req_id: string; question: string; options: string[]; recommended: number; why: string }
export type Disposition = 'edit_brief' | 'replan' | 'rebut'
export interface ColdReadComment { text: string; disposition: Disposition; reason: string }
export interface ColdReadUnresolved { text: string; reviewer_argument: string; claude_argument: string }
export interface ColdReadInput { spec_id: string; round: number; comments: ColdReadComment[]; unresolved: ColdReadUnresolved[] }
export interface ColdReadEntry { round: number; spec_round: number; spec_revision: number; at: string; reviewer?: string; billing?: 'sub' | 'api'; model?: string; comments: ColdReadComment[]; unresolved: ColdReadUnresolved[] }
export interface ReviewerPin { reviewer: string; billing: 'sub' | 'api'; model?: string; effort?: string }
export interface Checks { round: number; revision: number; agent: string; layer2: Record<string, string[]>; cold_read?: ColdReadEntry[]; reviewer?: ReviewerPin }
export interface Spec { schema: 1; id: string; status: 'draft' | 'confirmed' | 'superseded'; created_at: string; confirmed_at?: string; base_commit?: string; intent: string; requirements: Requirement[]; out_of_scope: string[]; supersedes?: string[]; open_questions: OpenQuestion[]; checks: Checks }
export interface SpecInput { spec_id?: string; slug: string; intent: string; requirements: Requirement[]; out_of_scope: string[]; supersedes?: string[]; open_questions?: OpenQuestion[] }

export const VERIFY_BY = ['test', 'diff', 'agent']
// 舊規格檔的 verify_by 'jev' 視為 'diff'（只在 validateSpec 正規化，讀檔不動）
const LEGACY: Record<string, VerifyBy> = { jev: 'diff' }
export const DISPOSITIONS = ['edit_brief', 'replan', 'rebut']
const REQ_ID = /^R\d+[a-z]?$/
const isStr = (v: unknown): v is string => typeof v === 'string'
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** 驗證 planner 送來的規格輸入；回傳所有錯誤而非只第一個。 */
export function validateSpec(input: unknown): { ok: true; value: SpecInput } | { ok: false; errors: string[] } {
  if (!isObj(input)) return { ok: false, errors: ['輸入必須是物件'] }
  const errors: string[] = []

  if (!isStr(input.intent) || !input.intent.trim()) errors.push('缺少 intent（一句話本意）')

  const ids = new Set<string>()
  const reqs: Requirement[] = []
  if (!Array.isArray(input.requirements) || input.requirements.length === 0) {
    errors.push('requirements 不可為空')
  } else {
    for (const [i, r] of input.requirements.entries()) {
      if (!isObj(r)) {
        errors.push(`requirements[${i}] 必須是物件`)
        continue
      }
      const label = isStr(r.id) ? r.id : `#${i}`
      if (!isStr(r.id) || !REQ_ID.test(r.id)) errors.push(`${label}：id 須符合 ^R\\d+[a-z]?$`)
      else if (ids.has(r.id)) errors.push(`${label}：id 重複`)
      else ids.add(r.id)
      if (!isStr(r.text) || !r.text.trim()) errors.push(`${label}：text 不可為空`)
      const vb = isStr(r.verify_by) ? (LEGACY[r.verify_by] ?? r.verify_by) : r.verify_by
      if (!isStr(vb) || !VERIFY_BY.includes(vb)) errors.push(`${label}：verify_by 須為 test／diff／agent`)
      reqs.push({ id: r.id as string, text: r.text as string, verify_by: vb as VerifyBy }) // 只留三個欄位
    }
  }

  if (!Array.isArray(input.out_of_scope) || !input.out_of_scope.every(isStr)) errors.push('out_of_scope 須為字串陣列')
  if (input.supersedes !== undefined && (!Array.isArray(input.supersedes) || !input.supersedes.every(isStr))) errors.push('supersedes 須為字串陣列')

  const oqs: OpenQuestion[] = []
  if (input.open_questions !== undefined) {
    if (!Array.isArray(input.open_questions)) errors.push('open_questions 須為陣列')
    else {
      for (const [i, q] of input.open_questions.entries()) {
        const label = `open_questions[${i}]`
        if (!isObj(q)) {
          errors.push(`${label} 必須是物件`)
          continue
        }
        if (!isStr(q.req_id) || !ids.has(q.req_id)) errors.push(`${label}：req_id 必須是存在的需求 id`)
        if (!isStr(q.question) || !q.question.trim()) errors.push(`${label}：question 不可為空`)
        if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 4 || !q.options.every(isStr)) {
          errors.push(`${label}：options 須為 2–4 個字串`)
        } else if (!Number.isInteger(q.recommended) || (q.recommended as number) < 0 || (q.recommended as number) >= q.options.length) {
          errors.push(`${label}：recommended 須為 options 的有效索引`)
        }
        if (!isStr(q.why)) errors.push(`${label}：why 須為字串`)
        oqs.push({ req_id: q.req_id as string, question: q.question as string, options: q.options as string[], recommended: q.recommended as number, why: q.why as string })
      }
    }
  }

  if (input.spec_id !== undefined && !isStr(input.spec_id)) errors.push('spec_id 須為字串')
  if (input.slug !== undefined && !isStr(input.slug)) errors.push('slug 須為字串')

  if (errors.length) return { ok: false, errors }
  const value: SpecInput = {
    slug: isStr(input.slug) ? input.slug : '',
    intent: input.intent as string,
    requirements: reqs,
    out_of_scope: input.out_of_scope as string[],
    open_questions: oqs,
  }
  if (isStr(input.spec_id)) value.spec_id = input.spec_id
  if (input.supersedes !== undefined) value.supersedes = input.supersedes as string[]
  return { ok: true, value }
}

/** 第 2 層：只標記可疑處，不判對錯。 */
export function flagSuspicious(text: string): string[] {
  const flags: string[] = []
  // 較長的詞先比對並從工作字串移除，避免「並且」同時被標成「並」「且」
  let rest = text
  for (const w of ['並且', '以及', '同時', '並', '且']) {
    if (rest.includes(w)) {
      flags.push(`conjunction:${w}`)
      rest = rest.split(w).join(' ')
    }
  }
  if (/,\s*and\b/i.test(text)) flags.push('conjunction:, and')
  for (const w of ['剛才', '上述', '前述', '這個', '那個']) if (text.includes(w)) flags.push(`pronoun:${w}`)
  if (/(?<!應)該/.test(text)) flags.push('pronoun:該') // 排除「應該」
  if (/\babove\b/i.test(text)) flags.push('pronoun:above')
  const len = Array.from(text).length
  if (len > 80) flags.push(`long:${len}`)
  return flags
}

/** 輪數：同一 agent 再送 → round+1；換 agent → revision+1、round 重算。無上限；confirm_plan 以此判斷規格是否更新。 */
export function roundState(prev: Checks | undefined, agentKey: string): { round: number; revision: number } {
  if (!prev) return { round: 1, revision: 1 }
  if (prev.agent === agentKey) return { round: prev.round + 1, revision: prev.revision }
  return { round: 1, revision: prev.revision + 1 }
}

/** 回給 planner／主 session 的報告：待問題目 → 第 2 層標記，最後附指示句。 */
export function formatReport(spec: Spec): string {
  const { checks } = spec
  const lines: string[] = [
    `規格 ${spec.id}（第 ${checks.round} 輪，revision ${checks.revision}，共 ${spec.requirements.length} 條）`,
  ]

  if (spec.open_questions.length) {
    lines.push('', '待問題目：')
    for (const q of spec.open_questions) {
      lines.push(`- ${q.req_id}：${q.question}（選項：${q.options.join(' / ')}；建議：${q.options[q.recommended]}；理由：${q.why}）`)
    }
  }
  const flagged = Object.keys(checks.layer2).filter(id => checks.layer2[id]!.length)
  if (flagged.length) {
    lines.push('', '第 2 層標記：')
    for (const id of flagged) lines.push(`- ${id}：${checks.layer2[id]!.join('、')}`)
  }

  // 每個有第 2 層標記的條目都已列入 open_questions（或根本沒有標記）→ 宣告全部通過（planner 據此結束）
  const asked = new Set(spec.open_questions.map(q => q.req_id))
  lines.push('')
  if (flagged.every(id => asked.has(id))) lines.push('全部通過：沒有待重寫的條目')
  lines.push('寫法問題自行重寫後帶 spec_id 再送出；需求問題列入 open_questions 並保留原條目')
  lines.push('第 2 層標記只是提示，判定為誤報可保留')
  return lines.join('\n')
}

const isPosInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1

/** 驗證 record_cold_read 的輸入；回傳所有錯誤。round 只驗正整數，輪數上限歸 SPEC_TAIL 管。 */
export function validateColdRead(input: unknown): { ok: true; value: ColdReadInput } | { ok: false; errors: string[] } {
  if (!isObj(input)) return { ok: false, errors: ['輸入必須是物件'] }
  const errors: string[] = []
  if (!isStr(input.spec_id) || !input.spec_id.trim()) errors.push('缺少 spec_id')
  if (!isPosInt(input.round)) errors.push('round 須為正整數')
  const comments: ColdReadComment[] = []
  if (!Array.isArray(input.comments)) errors.push('comments 須為陣列')
  else {
    for (const [i, c] of input.comments.entries()) {
      const label = `comments[${i}]`
      if (!isObj(c)) {
        errors.push(`${label} 必須是物件`)
        continue
      }
      if (!isStr(c.text) || !c.text.trim()) errors.push(`${label}：text 不可為空`)
      if (!isStr(c.disposition) || !DISPOSITIONS.includes(c.disposition)) errors.push(`${label}：disposition 須為 edit_brief／replan／rebut`)
      if (!isStr(c.reason)) errors.push(`${label}：reason 須為字串`)
      comments.push({ text: c.text as string, disposition: c.disposition as Disposition, reason: c.reason as string })
    }
  }
  const unresolved: ColdReadUnresolved[] = []
  if (!Array.isArray(input.unresolved)) errors.push('unresolved 須為陣列')
  else {
    for (const [i, u] of input.unresolved.entries()) {
      const label = `unresolved[${i}]`
      if (!isObj(u)) {
        errors.push(`${label} 必須是物件`)
        continue
      }
      for (const k of ['text', 'reviewer_argument', 'claude_argument'] as const) if (!isStr(u[k]) || !u[k].trim()) errors.push(`${label}：${k} 不可為空`)
      unresolved.push({ text: u.text as string, reviewer_argument: u.reviewer_argument as string, claude_argument: u.claude_argument as string })
    }
  }
  if (errors.length) return { ok: false, errors }
  return { ok: true, value: { spec_id: input.spec_id as string, round: input.round as number, comments, unresolved } }
}

/** 只增不改：在 checks.cold_read 末尾加一筆，記下寫入當下規格的 round／revision，並從 checks.reviewer 帶入 reviewer／billing／model（沒有就不寫鍵）；不動其他欄位、不改傳入物件。 */
export function appendColdRead(spec: Spec, input: Omit<ColdReadInput, 'spec_id'>, at: string): Spec {
  const pin = spec.checks.reviewer
  const entry: ColdReadEntry = {
    round: input.round,
    spec_round: spec.checks.round,
    spec_revision: spec.checks.revision,
    at,
    ...(pin ? { reviewer: pin.reviewer, billing: pin.billing, ...(pin.model !== undefined ? { model: pin.model } : {}) } : {}),
    comments: input.comments,
    unresolved: input.unresolved,
  }
  return { ...spec, checks: { ...spec.checks, cold_read: [...(spec.checks.cold_read ?? []), entry] } }
}

/** `YYYYMMDD-HHMM-<slug>`（UTC）；slug 清理為 [a-z0-9-]，撞名加 -2、-3。 */
export function makeSpecId(now: Date, slug: string, existing: Set<string>): string {
  const p = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}-${p(now.getUTCHours())}${p(now.getUTCMinutes())}`
  const clean = slug.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40).replace(/-$/, '') || 'spec'
  const base = `${stamp}-${clean}`
  if (!existing.has(base)) return base
  for (let n = 2; ; n++) if (!existing.has(`${base}-${n}`)) return `${base}-${n}`
}

/** 僅 `<toplevel>/context/specs/<name>.json`（第一層、無 `..`）為真。 */
export function isGuardedSpecPath(realPath: string, toplevel: string): boolean {
  // macOS 預設不分大小寫，`Context/Specs/x.json` 指向同一檔，故前綴不分大小寫比對
  const prefix = `${toplevel.replace(/\/+$/, '')}/context/specs/`.toLowerCase()
  if (realPath.split('/').includes('..') || !realPath.toLowerCase().startsWith(prefix)) return false
  const rest = realPath.slice(prefix.length)
  if (rest.includes('/') || rest.includes('..')) return false
  return rest.endsWith('.json') && rest.length > '.json'.length
}

/** submit_plan 重送時，是否作廢固定的審查者：只有既有的非 draft 規格才作廢（draft 重送要保留進行中的固定）。 */
export const clearsPin = (prev: Pick<Spec, 'status'> | null | undefined): boolean => prev != null && prev.status !== 'draft'
