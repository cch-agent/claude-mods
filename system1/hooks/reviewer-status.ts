// T3 填入：可用狀態（副作用；唯一一份）。
import type { Settings, Status, StatusTable } from './reviewer-types'

export async function statusOf($: any, _name: string, _s: Pick<Settings, 'custom'>): Promise<Status> {
  void $
  throw new Error('T3: not implemented')
}
export async function allStatuses($: any, _s: Pick<Settings, 'custom'>): Promise<StatusTable> {
  void $
  throw new Error('T3: not implemented')
}
export async function readSecrets($: any, _s: Pick<Settings, 'custom'>): Promise<string[]> {
  void $
  throw new Error('T3: not implemented')
}
export async function readKey($: any, _name: string): Promise<string | undefined> {
  void $
  throw new Error('T3: not implemented')
}
export function formatTable(_t: StatusTable): string {
  throw new Error('T3: not implemented')
}
