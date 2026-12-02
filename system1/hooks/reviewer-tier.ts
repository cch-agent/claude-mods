// T4 填入：Jev 檔位（唯一呼叫 TypeSafe 之處）。
import type { Kind, Settings, TierValue } from './reviewer-types'

export const API_URL = 'https://api.typesafe.ai/v1/systemone'
export interface TierState { kind: Kind; purpose: string; item_count: number; content_length: number }

export function buildTierRequest(_s: TierState): object {
  throw new Error('T4: not implemented')
}
export function parseTier(_text: string): 'fast' | 'deep' | null {
  throw new Error('T4: not implemented')
}
export async function pickTier($: any, _reviewer: string, _s: Settings, _st: TierState): Promise<TierValue> {
  void $
  throw new Error('T4: not implemented')
}
