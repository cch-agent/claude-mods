// T3 填入：設定解析與驗證（純）。
import type { Billing, Loaded } from './reviewer-types'

export type Layer = { ok: true; raw: Record<string, unknown> } | { ok: false; error: string }

export function parseLayer(_text: string | undefined, _path: string, _which: '全域檔' | '專案檔'): Layer {
  throw new Error('T3: not implemented')
}
export function resolveSettings(
  _globalRaw: Record<string, unknown>,
  _projectRaw: Record<string, unknown>,
  _paths: { global: string; project: string | undefined },
): Loaded {
  throw new Error('T3: not implemented')
}
export function parseArgs(
  _args: string,
): { show: true } | { show: false; reviewer: string; billing: string; model?: string; project: boolean } | { error: string } {
  throw new Error('T3: not implemented')
}
export function customNames(_globalRaw: Record<string, unknown>): string[] {
  throw new Error('T3: not implemented')
}
export function applyChoice(_raw: Record<string, unknown>, _reviewer: string, _billing: Billing, _model?: string): Record<string, unknown> {
  throw new Error('T3: not implemented')
}
export function addApproved(_globalRaw: Record<string, unknown>, _root: string): Record<string, unknown> {
  throw new Error('T3: not implemented')
}
