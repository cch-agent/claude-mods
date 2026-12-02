// T4 填入：唯一執行函式（spawn、30 分鐘逾時、暫存目錄）。
import type { Invocation, RunFiles } from './reviewer-cli'
import type { TierValue } from './reviewer-types'

export type Exec = { ok: true; output: string; code: 0 } | { ok: false; reason: string; tail: string }

export async function execute(
  $: any,
  _root: string,
  _build: (f: RunFiles) => Invocation,
  _signal: AbortSignal,
): Promise<Exec & { applied: TierValue }> {
  void $
  throw new Error('T4: not implemented')
}
