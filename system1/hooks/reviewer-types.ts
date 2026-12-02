// 審查者可切換：共用型別與常數（純，無副作用）。

export type Billing = 'sub' | 'api'
export type Kind = 'cold_read' | 'discussion' | 'code_review'
export type Builtin = 'codex' | 'grok' | 'gemini'
export const BUILTINS: readonly Builtin[] = ['codex', 'grok', 'gemini']
export const isBuiltin = (n: string): n is Builtin => (BUILTINS as readonly string[]).includes(n)
export const KINDS: readonly Kind[] = ['cold_read', 'discussion', 'code_review']

export interface TierValue { model?: string; effort?: string }
export interface Tiers { fast?: TierValue; deep?: TierValue }
export interface CustomCli { sub?: string[]; api?: string[]; prompt: 'stdin' | 'arg' | 'file'; api_key_env?: string }

/** 合併驗證後的設定。custom、tiers、approved 只來自全域檔 */
export interface Settings {
  reviewer: string
  billing: Billing
  model?: string
  projectEffective: boolean // 專案檔 reviewer／billing／model 任一項存在
  custom: Record<string, CustomCli>
  tiers: Record<string, Tiers>
  approved: string[]
}

/** 這次要跑的選擇；source 為 pinned 時 model／effort 照抄，不問 Jev */
export interface Choice { reviewer: string; billing: Billing; model?: string; effort?: string; source: 'settings' | 'reselect' | 'pinned' }
/** 存進 checks.reviewer */
export interface PinnedReviewer { reviewer: string; billing: Billing; model?: string; effort?: string }

export type Verdict = { ok: true } | { ok: false; reason: string }
export type Status = Record<Billing, Verdict>
export type StatusTable = { name: string; status: Status }[]

export interface CliInfo {
  exe: string
  keyEnv: string
  unset: readonly string[]
  probe: readonly string[]
  loggedIn(r: { exitCode: number; stdout: string; stderr: string }): boolean
}

// 簡報第 11–15 點。loggedIn 看 stdout＋stderr 合併（各家不保證寫到哪一邊）
export const CLI: Record<Builtin, CliInfo> = {
  codex: {
    exe: 'codex',
    keyEnv: 'CODEX_API_KEY',
    unset: ['CODEX_API_KEY', 'OPENAI_API_KEY'],
    probe: ['codex', 'login', 'status'],
    loggedIn: r => (r.stdout + '\n' + r.stderr).includes('ChatGPT'),
  },
  grok: {
    exe: 'grok',
    keyEnv: 'XAI_API_KEY',
    unset: ['XAI_API_KEY', 'GROK_CODE_XAI_API_KEY'],
    probe: ['grok', 'models'],
    loggedIn: r => (r.stdout + '\n' + r.stderr).includes('logged in with'),
  },
  gemini: {
    exe: 'agy',
    keyEnv: 'GEMINI_API_KEY',
    unset: ['GEMINI_API_KEY'],
    probe: ['agy', 'models'],
    loggedIn: r => r.exitCode === 0,
  },
}

// 簡報第 17 點
export const DEFAULT_TIERS: Record<Builtin, Required<Tiers>> = {
  codex: { fast: { model: 'gpt-6.2-sol', effort: 'medium' }, deep: { model: 'gpt-6.2-astra', effort: 'high' } },
  grok: { fast: { model: 'grok-4.7', effort: 'medium' }, deep: { model: 'grok-4.7', effort: 'xhigh' } },
  gemini: { fast: { model: 'gemini-4-hydrogen-medium' }, deep: { model: 'gemini-4-carbon-high' } },
}

export const TIMEOUT_MS = 1_800_000

export type Loaded = { ok: true; settings: Settings } | { ok: false; error: string }

/** run_reviewer 驗證後的輸入 */
export interface RunInput {
  kind: Kind
  purpose: string
  content: string
  spec_id?: string
  item_count?: number
  reviewer?: string
  billing?: Billing
}
