// T3 填入：讀寫兩層設定（副作用）。
import type { Layer } from './reviewer-config'
import type { Loaded } from './reviewer-types'

export interface Paths { global: string; project: string | undefined }

export async function paths($: any, _root: string): Promise<Paths> {
  void $
  throw new Error('T3: not implemented')
}
export async function readLayers($: any, _p: Paths): Promise<{ global: Layer; project: Layer }> {
  void $
  throw new Error('T3: not implemented')
}
export async function loadSettings($: any, _root: string): Promise<Loaded> {
  void $
  throw new Error('T3: not implemented')
}
export async function updateLayer(
  $: any,
  _path: string,
  _which: '全域檔' | '專案檔',
  _f: (raw: Record<string, unknown>) => Record<string, unknown>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  void $
  throw new Error('T3: not implemented')
}
