// Jev 檔位（唯一呼叫 TypeSafe 之處）。
import { DEFAULT_TIERS } from './reviewer-types'
import type { Kind, Settings, TierValue, Tiers } from './reviewer-types'

export const API_URL = 'https://api.typesafe.ai/v1/systemone'
export interface TierState { kind: Kind; purpose: string; item_count: number; content_length: number }

const QID = 'needs_deep_reasoning'

/** state 只有任務類型、一句目的、條目數、內容長度；questions 只有一題 */
export function buildTierRequest(s: TierState): object {
  return {
    model: 'jev-latest',
    state: { kind: s.kind, purpose: s.purpose, item_count: s.item_count, content_length: s.content_length },
    questions: {
      [QID]: { type: 'noul', instructions: { task: '`state`', question: '這次審查是否需要深入推理' } },
    },
  }
}

/** answers.<id>.noul，≥0.5 deep；缺漏或不在 [0,1] → null */
export function parseTier(text: string): 'fast' | 'deep' | null {
  try {
    const v = (JSON.parse(text) as { answers?: Record<string, { noul?: unknown }> })?.answers?.[QID]?.noul
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) return null
    return v >= 0.5 ? 'deep' : 'fast'
  } catch {
    return null
  }
}

function merged(reviewer: string, s: Settings): Tiers | undefined {
  const base = (DEFAULT_TIERS as Record<string, Required<Tiers> | undefined>)[reviewer]
  const own = s.tiers[reviewer]
  if (!base && !own) return undefined
  const out: Tiers = {}
  for (const t of ['fast', 'deep'] as const) out[t] = { ...base?.[t], ...own?.[t] }
  return out
}

/** 沒有檔位表、沒有 key、逾時、錯誤、格式不符一律回 {}（CLI 預設） */
export async function pickTier($: any, reviewer: string, s: Settings, st: TierState): Promise<TierValue> {
  const tiers = merged(reviewer, s)
  if (!tiers) return {}
  const key = (await Promise.resolve($.env.get('TYPESAFE_API_KEY')).catch(() => undefined)) as string | undefined
  if (!key) return {}
  let timer: { cancel: () => void } | undefined
  try {
    const call: Promise<'fast' | 'deep' | null> = Promise.resolve(
      $.http.fetch(API_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(buildTierRequest(st)),
      }),
    ).then(
      (r: { ok: boolean; text: string }) => (r.ok ? parseTier(r.text) : null),
      () => null,
    )
    const timeout = new Promise<null>(res => {
      timer = $.clock.after(3000, () => res(null))
    })
    const t = await Promise.race([call, timeout])
    return t ? { ...tiers[t] } : {}
  } catch {
    return {}
  } finally {
    timer?.cancel()
  }
}
