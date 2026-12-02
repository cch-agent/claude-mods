import { test, expect } from 'claude-code/testing'

import { HOME, kit, ROOT } from './testkit'

const G = `${HOME}/.claude/reviewer.json`
const P = `${ROOT}/.claude/reviewer.json`
const AGY = `${HOME}/.gemini/antigravity-cli/settings.json`

type World = {
  g?: unknown
  p?: unknown
  env?: Record<string, string>
  missing?: string[]
  codexIn?: boolean
  grokIn?: boolean
  agyIn?: boolean
  agy?: unknown
}

const MYCLI = { mycli: { sub: ['mycli', '-p', '{prompt}'], api: ['mycli', '--api', '{prompt}'], prompt: 'arg', api_key_env: 'MY_KEY' } }

function mk(on: any, w: World = {}) {
  const files: Record<string, string> = {}
  const put = (path: string, v: unknown) => {
    if (v !== undefined) files[path] = typeof v === 'string' ? v : JSON.stringify(v)
  }
  put(G, w.g)
  put(P, w.p)
  put(AGY, w.agy)
  return kit(on, {
    files,
    env: { HOME, ...w.env },
    run: argv => {
      const a = argv.join(' ')
      if (argv[0] === 'which') return { exitCode: w.missing?.includes(argv[1]) ? 1 : 0, stdout: `/bin/${argv[1]}` }
      if (a.endsWith('codex login status')) return w.codexIn === false ? { exitCode: 1, stdout: 'Not logged in' } : { stdout: 'Logged in using ChatGPT' }
      if (a.endsWith('grok models')) return w.grokIn === false ? { exitCode: 1, stdout: 'none' } : { stdout: 'logged in with x' }
      if (a.endsWith('agy models')) return { exitCode: w.agyIn === false ? 1 : 0 }
      return undefined
    },
  })
}

const reviewerCommand = async ($: any, args: string, _root?: string): Promise<string> =>
  ((await $.command.run({ command: 'reviewer', args })) as any).text as string

const json = (k: { files: Map<string, string> }, path: string) => JSON.parse(k.files.get(path) ?? 'null')

type Case = { name: string; w?: World; args: string; check: (k: ReturnType<typeof mk>, out: string) => void }
const cases: Case[] = [
  // 寫入：全域檔
  { name: 'R8h：全域檔只有 custom 鍵、無專案檔，不帶參數 → 生效 codex、sub', w: { g: { custom: MYCLI } }, args: '', check: (_, o) => { expect(o).toContain('reviewer=codex'); expect(o).toContain('billing=sub') } },
  { name: 'R15：/reviewer grok sub → 全域 reviewer grok、billing sub', args: 'grok sub', check: k => { expect(json(k, G).reviewer).toBe('grok'); expect(json(k, G).billing).toBe('sub') } },
  { name: 'R15b：/reviewer grok sub m1 → 全域 model m1', args: 'grok sub m1', check: k => expect(json(k, G).model).toBe('m1') },
  { name: 'R15c：全域 model m1，/reviewer grok sub → 無 model 鍵', w: { g: { model: 'm1' } }, args: 'grok sub', check: k => expect('model' in json(k, G)).toBe(false) },
  { name: 'R15d：全域含 custom、tiers，/reviewer grok sub → 兩鍵不變', w: { g: { custom: MYCLI, tiers: { mycli: { fast: { model: 'a' } } } } }, args: 'grok sub', check: k => { expect(json(k, G).custom).toEqual(MYCLI); expect(json(k, G).tiers).toEqual({ mycli: { fast: { model: 'a' } } }) } },
  { name: 'R15e：approved_api_projects 為 [/p]，/reviewer grok sub → 仍為 [/p]', w: { g: { approved_api_projects: ['/p'] } }, args: 'grok sub', check: k => expect(json(k, G).approved_api_projects).toEqual(['/p']) },
  { name: 'R15f：custom.mycli，/reviewer mycli sub → 全域 reviewer mycli', w: { g: { custom: MYCLI } }, args: 'mycli sub', check: k => expect(json(k, G).reviewer).toBe('mycli') },
  { name: 'R15g：custom.mycli，/reviewer mycli sub --project → 專案 reviewer mycli', w: { g: { custom: MYCLI } }, args: 'mycli sub --project', check: k => expect(json(k, P).reviewer).toBe('mycli') },
  { name: 'R15h：/reviewer grok api → 全域 grok、api', args: 'grok api', check: k => { expect(json(k, G).reviewer).toBe('grok'); expect(json(k, G).billing).toBe('api') } },
  { name: 'R15i：/reviewer codex api → 全域 codex、api', args: 'codex api', check: k => { expect(json(k, G).reviewer).toBe('codex'); expect(json(k, G).billing).toBe('api') } },
  { name: 'R15j：/reviewer gemini api m1 → gemini、api、m1', args: 'gemini api m1', check: k => expect(json(k, G)).toEqual({ reviewer: 'gemini', billing: 'api', model: 'm1' }) },
  { name: 'R15k：custom.mycli 有 api，/reviewer mycli api → 全域 billing api', w: { g: { custom: MYCLI } }, args: 'mycli api', check: k => expect(json(k, G).billing).toBe('api') },
  { name: 'R15l：全域 billing api，/reviewer grok sub → billing sub', w: { g: { billing: 'api' } }, args: 'grok sub', check: k => expect(json(k, G).billing).toBe('sub') },
  // 寫入：專案檔
  { name: 'R16：--project 只寫專案檔一個檔', args: 'grok sub --project', check: k => expect(k.writes).toEqual([P]) },
  { name: 'R16b：--project → 專案 reviewer grok、billing sub', args: 'grok sub --project', check: k => expect(json(k, P)).toMatchObject({ reviewer: 'grok', billing: 'sub' }) },
  { name: 'R16c：--project 帶 model → 專案 model m1', args: 'grok sub m1 --project', check: k => expect(json(k, P).model).toBe('m1') },
  { name: 'R16d：專案 model m1，--project 不帶 model → 無 model 鍵', w: { p: { model: 'm1' } }, args: 'grok sub --project', check: k => expect('model' in json(k, P)).toBe(false) },
  { name: 'R16e：專案含 tiers，--project → tiers 不變', w: { p: { tiers: { grok: { fast: { model: 'z' } } } } }, args: 'grok sub --project', check: k => expect(json(k, P).tiers).toEqual({ grok: { fast: { model: 'z' } } }) },
  { name: 'R16f：--project grok api → 專案 grok、api', args: 'grok api --project', check: k => expect(json(k, P)).toMatchObject({ reviewer: 'grok', billing: 'api' }) },
  { name: 'R16g：/reviewer grok sub 只寫全域檔一個檔', args: 'grok sub', check: k => expect(k.writes).toEqual([G]) },
  // 拒絕
  { name: 'R17：/reviewer foo sub → 不寫檔', args: 'foo sub', check: k => expect(k.writes).toEqual([]) },
  { name: 'R17b：/reviewer foo sub → 回覆含 codex、grok、gemini', args: 'foo sub', check: (_, o) => { for (const n of ['codex', 'grok', 'gemini']) expect(o).toContain(n) } },
  { name: 'R17c：/reviewer grok free → 不寫檔', args: 'grok free', check: k => expect(k.writes).toEqual([]) },
  { name: 'R17d：/reviewer grok free → 回覆含 sub、api', args: 'grok free', check: (_, o) => { expect(o).toContain('sub'); expect(o).toContain('api') } },
  { name: "R17e：全域檔為 '{'，/reviewer grok sub → 不寫檔", w: { g: '{' }, args: 'grok sub', check: k => expect(k.writes).toEqual([]) },
  { name: "R17f：全域檔為 '{'，/reviewer grok sub → 回覆含 reviewer.json", w: { g: '{' }, args: 'grok sub', check: (_, o) => expect(o).toContain('reviewer.json') },
  { name: "R17g：全域檔為 '{'，--project → 不寫檔", w: { g: '{' }, args: 'grok sub --project', check: k => expect(k.writes).toEqual([]) },
  { name: 'R17h：全域有 custom.mycli，/reviewer foo sub → 回覆含 mycli', w: { g: { custom: MYCLI } }, args: 'foo sub', check: (_, o) => expect(o).toContain('mycli') },
  { name: 'R17i：custom.x 只在專案檔，/reviewer x sub → 不寫檔', w: { p: { custom: { x: MYCLI.mycli } } }, args: 'x sub', check: k => expect(k.writes).toEqual([]) },
  { name: "R17j：全域檔為 '{'，--project → 回覆含 reviewer.json", w: { g: '{' }, args: 'grok sub --project', check: (_, o) => expect(o).toContain('reviewer.json') },
  { name: 'R17k：custom.x 只在專案檔，/reviewer x sub → 回覆含 codex、grok、gemini', w: { p: { custom: { x: MYCLI.mycli } } }, args: 'x sub', check: (_, o) => { for (const n of ['codex', 'grok', 'gemini']) expect(o).toContain(n) } },
  { name: 'R17l：/reviewer foo sub --project → 不寫檔', args: 'foo sub --project', check: k => expect(k.writes).toEqual([]) },
  { name: 'R17m：/reviewer grok free --project → 不寫檔', args: 'grok free --project', check: k => expect(k.writes).toEqual([]) },
  { name: 'R17n：/reviewer foo sub --project → 回覆含 codex、grok、gemini', args: 'foo sub --project', check: (_, o) => { for (const n of ['codex', 'grok', 'gemini']) expect(o).toContain(n) } },
  { name: 'R17o：/reviewer grok free --project → 回覆含 sub、api', args: 'grok free --project', check: (_, o) => { expect(o).toContain('sub'); expect(o).toContain('api') } },
  // 顯示
  { name: 'R18：全域 grok＋sub＋m1，/reviewer → 含 grok、sub、m1', w: { g: { reviewer: 'grok', billing: 'sub', model: 'm1' } }, args: '', check: (_, o) => { expect(o).toContain('reviewer=grok'); expect(o).toContain('billing=sub'); expect(o).toContain('model=m1') } },
  { name: 'R18b：全域有 custom.mycli，/reviewer → 列出四家狀態', w: { g: { custom: MYCLI } }, args: '', check: (_, o) => { for (const n of ['codex', 'grok', 'gemini', 'mycli']) expect(o).toContain(`- ${n}：`) } },
  { name: 'R18c：/reviewer 不帶參數 → 不寫檔', args: '', check: k => expect(k.writes).toEqual([]) },
  { name: 'R18d：全域 codex＋sub＋m1、專案只有 billing api → codex、api、m1', w: { g: { reviewer: 'codex', billing: 'sub', model: 'm1' }, p: { billing: 'api' } }, args: '', check: (_, o) => { expect(o).toContain('reviewer=codex'); expect(o).toContain('billing=api'); expect(o).toContain('model=m1') } },
  { name: 'R18e：全域 codex＋sub＋m1、專案只有 reviewer grok → grok、sub、無 model', w: { g: { reviewer: 'codex', billing: 'sub', model: 'm1' }, p: { reviewer: 'grok' } }, args: '', check: (_, o) => { expect(o).toContain('reviewer=grok'); expect(o).toContain('billing=sub'); expect(o).toContain('model=（未指定）'); expect(o).not.toContain('m1') } },
  { name: 'R18f：grok 已登入、無 XAI_API_KEY → sub 可用、api 不可用', args: '', check: (_, o) => expect(o).toContain('- grok：sub 可用、api 不可用（缺 XAI_API_KEY）') },
  { name: 'R18g：codex 未登入、CODEX_API_KEY 有值 → sub 不可用、api 可用', w: { codexIn: false, env: { CODEX_API_KEY: 'k' } }, args: '', check: (_, o) => expect(o).toContain('- codex：sub 不可用（未登入）、api 可用') },
  { name: 'R18h：agy models 退出碼 1、GEMINI_API_KEY 有值 → sub 不可用、api 可用', w: { agyIn: false, env: { GEMINI_API_KEY: 'k' } }, args: '', check: (_, o) => expect(o).toContain('- gemini：sub 不可用（未登入）、api 可用') },
  { name: 'R18i：custom.mycli 只有 sub、argv[0] 存在 → sub 可用、api 不可用', w: { g: { custom: { mycli: { sub: ['mycli', '{prompt}'], prompt: 'arg' } } } }, args: '', check: (_, o) => expect(o).toContain('- mycli：sub 可用、api 不可用（不支援此計費）') },
  { name: 'R18j：custom.mycli 有 sub、api，MY_KEY 未設 → api 不可用', w: { g: { custom: MYCLI } }, args: '', check: (_, o) => expect(o).toContain('- mycli：sub 可用、api 不可用（缺 MY_KEY）') },
  { name: 'R18k：custom.mycli 有 sub、api，MY_KEY 有值 → api 可用', w: { g: { custom: MYCLI }, env: { MY_KEY: 'v' } }, args: '', check: (_, o) => expect(o).toContain('- mycli：sub 可用、api 可用') },
  { name: 'R18l：codex 已登入、無 CODEX_API_KEY → sub 可用、api 不可用', args: '', check: (_, o) => expect(o).toContain('- codex：sub 可用、api 不可用（缺 CODEX_API_KEY）') },
  { name: 'R18m：grok 未登入、XAI_API_KEY 有值 → sub 不可用、api 可用', w: { grokIn: false, env: { XAI_API_KEY: 'k' } }, args: '', check: (_, o) => expect(o).toContain('- grok：sub 不可用（未登入）、api 可用') },
  { name: 'R18n：agy models 退出碼 0、無 GEMINI_API_KEY → sub 可用、api 不可用', args: '', check: (_, o) => expect(o).toContain('- gemini：sub 可用、api 不可用（缺 GEMINI_API_KEY）') },
  { name: 'R18o：codex 未安裝、CODEX_API_KEY 有值 → sub、api 都不可用', w: { missing: ['codex'], env: { CODEX_API_KEY: 'k' } }, args: '', check: (_, o) => expect(o).toContain('- codex：sub 不可用（未安裝）、api 不可用（未安裝）') },
  { name: "R18p：全域檔為 '{'，/reviewer → 回覆含 reviewer.json", w: { g: '{' }, args: '', check: (_, o) => expect(o).toContain('reviewer.json') },
  { name: 'R24q：XAI_API_KEY 為 secret，/reviewer → 回覆不含 secret', w: { env: { XAI_API_KEY: 'secret' } }, args: '', check: (_, o) => expect(o).not.toContain('secret') },
  { name: 'R27d：agy settings modelProvider 為 gemini → gemini sub 不可用', w: { agy: { modelProvider: 'gemini' } }, args: '', check: (_, o) => expect(o).toContain('- gemini：sub 不可用（agy modelProvider 為 gemini）') },
  { name: 'R27f：modelProvider gemini、GEMINI_API_KEY 有值 → gemini api 可用', w: { agy: { modelProvider: 'gemini' }, env: { GEMINI_API_KEY: 'k' } }, args: '', check: (_, o) => expect(o).toContain('sub 不可用（agy modelProvider 為 gemini）、api 可用') },
  { name: 'R59：grok 未安裝、XAI_API_KEY 有值 → sub、api 都不可用', w: { missing: ['grok'], env: { XAI_API_KEY: 'k' } }, args: '', check: (_, o) => expect(o).toContain('- grok：sub 不可用（未安裝）、api 不可用（未安裝）') },
  { name: 'R59b：agy 未安裝、GEMINI_API_KEY 有值 → sub、api 都不可用', w: { missing: ['agy'], env: { GEMINI_API_KEY: 'k' } }, args: '', check: (_, o) => expect(o).toContain('- gemini：sub 不可用（未安裝）、api 不可用（未安裝）') },
  { name: 'R59c：mycli 的 argv[0] 都不存在、MY_KEY 有值 → sub、api 都不可用', w: { g: { custom: MYCLI }, missing: ['mycli'], env: { MY_KEY: 'v' } }, args: '', check: (_, o) => expect(o).toContain('- mycli：sub 不可用（未安裝）、api 不可用（未安裝）') },
  { name: 'R59m：agy 未安裝、modelProvider gemini、GEMINI_API_KEY 有值 → api 不可用', w: { missing: ['agy'], agy: { modelProvider: 'gemini' }, env: { GEMINI_API_KEY: 'k' } }, args: '', check: (_, o) => expect(o).toContain('- gemini：sub 不可用（未安裝）、api 不可用（未安裝）') },
  // 補強（不佔 R 編號）
  { name: "缺口8：專案檔為 '{' → 只顯示錯誤，不顯示生效設定", w: { p: '{' }, args: '', check: (_, o) => { expect(o).toContain(P); expect(o).not.toContain('生效設定') } },
  { name: "缺口8：專案檔 billing 'free' → 指出 billing，不顯示生效設定", w: { p: { billing: 'free' } }, args: '', check: (_, o) => { expect(o).toContain('billing'); expect(o).not.toContain('生效設定') } },
  { name: '缺口8：兩檔皆無 → 預設 codex、sub', args: '', check: (_, o) => { expect(o).toContain('reviewer=codex'); expect(o).toContain('billing=sub') } },
]

for (const c of cases) {
  test(c.name, async ($, on) => {
    const k = mk(on, c.w)
    const out = await reviewerCommand($, c.args, ROOT)
    c.check(k, out)
  })
}

test('專案檔 reviewer.json 壞掉時，寫專案檔不覆蓋、回覆含路徑', async ($, on) => {
  const k = mk(on, { p: '{' })
  const out = await reviewerCommand($, 'grok sub --project', ROOT)
  expect(k.writes).toEqual([])
  expect(out).toContain(P)
})

test('gemini sub：agy settings.json 無法解析 → sub 不可用', async ($, on) => {
  mk(on, { agy: '{' })
  expect(await reviewerCommand($, '', ROOT)).toContain('- gemini：sub 不可用（agy settings.json 無法解析）')
})
