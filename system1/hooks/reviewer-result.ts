// T4 填入：結果判定與格式化（純）。
import type { Choice, Kind, StatusTable, TierValue, Verdict } from './reviewer-types'

export function judge(_kind: Kind, _output: string): Verdict {
  throw new Error('T4: not implemented')
}
export function maskSecrets(_text: string, _secrets: string[]): string {
  throw new Error('T4: not implemented')
}
export function tail(_text: string, _max = 2000): string {
  throw new Error('T4: not implemented')
}
export function formatSuccess(_c: Choice, _applied: TierValue, _output: string): string {
  throw new Error('T4: not implemented')
}
export function formatFailure(_reason: string, _tail: string, _table: StatusTable | undefined): string {
  throw new Error('T4: not implemented')
}
export function formatInputError(_reason: string): string {
  throw new Error('T4: not implemented')
}
