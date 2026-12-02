// T6 填入完整版；T1 只放可編譯骨架。
import type { Choice, PinnedReviewer, RunInput, Settings, Verdict } from './reviewer-types'

export type Selected = { ok: true; choice: Choice } | { ok: false; reason: string; kind: 'input' | 'refused' }

export function chooseReviewer(_input: RunInput, _pinned: PinnedReviewer | undefined, _s: Settings): Selected {
  throw new Error('T5/T6: not implemented')
}
export async function consent($: any, _root: string, _c: Choice, _s: Settings): Promise<Verdict> {
  void $
  throw new Error('T6: not implemented')
}
export async function persistPin($: any, _root: string, _specId: string, _epoch: number, _pin: PinnedReviewer): Promise<Verdict> {
  void $
  throw new Error('T6: not implemented')
}
