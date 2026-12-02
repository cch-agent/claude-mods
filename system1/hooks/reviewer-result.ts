// 結果判定與格式化（純）。
import { CONCLUSION_AGREE, CONCLUSION_OBJECT } from './reviewer-cli'
import { formatTable } from './reviewer-status'
import type { Choice, Kind, StatusTable, TierValue, Verdict } from './reviewer-types'

/** 成功判定：空白、cold_read 的結論行（最後一個非空行）。用遮蔽前的文字 */
export function judge(kind: Kind, output: string): Verdict {
  if (output.trim() === '') return { ok: false, reason: '審查者輸出為空' }
  if (kind === 'cold_read') {
    const last = output
      .split('\n')
      .map(l => l.trim())
      .filter(l => l !== '')
      .pop()
    if (last !== CONCLUSION_AGREE && last !== CONCLUSION_OBJECT) {
      return { ok: false, reason: '輸出缺少結論行（最後一個非空行須為「結論：同意」或「結論：仍有意見」）' }
    }
  }
  return { ok: true }
}

/** 長的先換；空值略過 */
export function maskSecrets(text: string, secrets: string[]): string {
  let out = text
  for (const s of [...new Set(secrets)].filter(v => v !== '').sort((a, b) => b.length - a.length)) out = out.split(s).join('***')
  return out
}

/** 取末段。呼叫端先遮蔽再截，避免 key 被切半 */
export function tail(text: string, max = 2000): string {
  return text.length > max ? text.slice(text.length - max) : text
}

export function formatSuccess(c: Choice, applied: TierValue, output: string): string {
  const lines = [`審查者：${c.reviewer}`, `計費方式：${c.billing}`, `model：${applied.model ?? '（CLI 預設）'}`]
  if (applied.effort !== undefined) lines.push(`effort：${applied.effort}`)
  return `${lines.join('\n')}\n\n${output}`
}

export function formatFailure(reason: string, tailText: string, table: StatusTable | undefined): string {
  let out = `審查失敗：${reason}`
  if (tailText) out += `\n\n輸出末段：\n${tailText}`
  if (table) out += `\n\n各審查者可用狀態：\n${formatTable(table)}`
  return out
}

export function formatInputError(reason: string): string {
  return `錯誤：${reason}`
}
