// T4 填入：指令組裝（純）。T1 只放簽名與完成品 envPrefix。
import type { Choice, CustomCli, Kind, TierValue } from './reviewer-types'

export interface RunFiles { prompt: string; out: string; missingAuth: string }
export interface Invocation {
  argv: string[]
  env?: Record<string, string>
  input?: string
  promptFile?: string
  outputFrom: 'stdout' | 'file'
  applied: TierValue
}

/** sub：['env','-u',A,…]；無→[] */
export function envPrefix(unset: readonly string[]): string[] {
  return unset.length ? ['env', ...unset.flatMap(v => ['-u', v])] : []
}

export function buildPrompt(_kind: Kind, _content: string): string {
  throw new Error('T4: not implemented')
}

export function buildInvocation(_c: Choice, _custom: CustomCli | undefined, _prompt: string, _f: RunFiles): Invocation {
  throw new Error('T4: not implemented')
}
