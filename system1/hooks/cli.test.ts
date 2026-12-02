import { test, expect } from 'claude-code/testing'

import { buildInvocation, buildPrompt } from './reviewer-cli'
import type { Choice, CustomCli } from './reviewer-types'

const F = { prompt: '/io/prompt.md', out: '/io/out.txt', missingAuth: '/io/no-auth.json' }
const ch = (reviewer: string, billing: 'sub' | 'api', model?: string, effort?: string): Choice => ({ reviewer, billing, model, effort, source: 'settings' })
const cu = (o: Partial<CustomCli> & { sub?: string[]; api?: string[] }): CustomCli => ({ prompt: 'stdin', ...o })

test('R34h：codex、code_review、content C → stdin 為 C', () => {
  const inv = buildInvocation(ch('codex', 'sub'), undefined, buildPrompt('code_review', 'C'), F)
  expect(inv.input).toBe('C')
})

test('R34i：codex、cold_read、content C → stdin 以 C 開頭', () => {
  expect(buildInvocation(ch('codex', 'sub'), undefined, buildPrompt('cold_read', 'C'), F).input!.startsWith('C')).toBe(true)
})

// 結論行要求：每家每傳法 × 兩種結論，各自一條 R
const CONCL: [string, string, (p: string) => string | undefined][] = [
  ['codex stdin', 'codex', p => buildInvocation(ch('codex', 'sub'), undefined, p, F).input],
  ['grok prompt 檔', 'grok', p => buildInvocation(ch('grok', 'sub'), undefined, p, F).promptFile],
  ['gemini -p', 'gemini', p => { const a = buildInvocation(ch('gemini', 'sub'), undefined, p, F).argv; return a[a.indexOf('-p') + 1] }],
  ['custom stdin', 'x', p => buildInvocation(ch('x', 'api'), cu({ api: ['x'], prompt: 'stdin' }), p, F).input],
  ['custom arg', 'x', p => buildInvocation(ch('x', 'api'), cu({ api: ['x', '{prompt}'], prompt: 'arg' }), p, F).argv[1]],
  ['custom file', 'x', p => buildInvocation(ch('x', 'api'), cu({ api: ['x', '{prompt_file}'], prompt: 'file' }), p, F).promptFile],
]
for (const [name, , get] of CONCL) {
  for (const c of ['結論：同意', '結論：仍有意見']) {
    test(`R34：${name}、cold_read、content C → 在 C 之後含「${c}」`, () => {
      const v = get(buildPrompt('cold_read', 'C'))!
      expect(v.startsWith('C')).toBe(true)
      expect(v.indexOf(c)).toBeGreaterThan(0)
    })
  }
}

test('R34f：非 cold_read 不附加任何文字', () => {
  expect(buildPrompt('discussion', 'abc')).toBe('abc')
  expect(buildPrompt('code_review', 'abc')).toBe('abc')
})

// 指令形狀：4 家 × 計費 × model／effort（缺口 1、3 的純函式部分）
test('R12：codex sub 完整 argv', () => {
  expect(buildInvocation(ch('codex', 'sub', 'm1', 'high'), undefined, 'P', F).argv).toEqual([
    'env', '-u', 'CODEX_API_KEY', '-u', 'OPENAI_API_KEY', 'codex', 'exec', '-s', 'read-only', '--skip-git-repo-check', '--ephemeral',
    '-o', '/io/out.txt', '-m', 'm1', '-c', 'model_reasoning_effort=high', '-',
  ])
})
test('R13：codex api 不帶 env -u、無 model 無 effort', () => {
  const inv = buildInvocation(ch('codex', 'api'), undefined, 'P', F)
  expect(inv.argv[0]).toBe('codex')
  expect(inv.argv).not.toContain('-m')
  expect(inv.argv).not.toContain('-c')
  expect(inv.applied).toEqual({})
  expect(inv.outputFrom).toBe('file')
})
test('R12：grok sub argv 與 prompt 檔', () => {
  const inv = buildInvocation(ch('grok', 'sub', 'g1', 'xhigh'), undefined, 'P', F)
  expect(inv.argv).toEqual([
    'env', '-u', 'XAI_API_KEY', '-u', 'GROK_CODE_XAI_API_KEY', 'grok', '--prompt-file', '/io/prompt.md', '--sandbox', 'read-only',
    '--no-memory', '--disable-web-search', '--no-subagents', '-m', 'g1', '--reasoning-effort', 'xhigh',
  ])
  expect(inv.promptFile).toBe('P')
  expect(inv.env).toBeUndefined()
})
test('R13：grok api 設 GROK_AUTH_PATH 為不存在的檔、不帶 env -u', () => {
  const inv = buildInvocation(ch('grok', 'api'), undefined, 'P', F)
  expect(inv.argv[0]).toBe('grok')
  expect(inv.env).toEqual({ GROK_AUTH_PATH: '/io/no-auth.json' })
})
test('R12：gemini sub argv，無 effort', () => {
  const inv = buildInvocation(ch('gemini', 'sub', 'gm', 'high'), undefined, 'P', F)
  expect(inv.argv).toEqual(['env', '-u', 'GEMINI_API_KEY', 'agy', '--sandbox', '--model', 'gm', '-p', 'P'])
  expect(inv.applied).toEqual({ model: 'gm' })
})
test('R13：gemini api 帶 --settings modelProvider、不帶 env -u', () => {
  const inv = buildInvocation(ch('gemini', 'api'), undefined, 'P', F)
  expect(inv.argv).toEqual(['agy', '--sandbox', '--settings', '{"modelProvider":"gemini"}', '-p', 'P'])
})
test('R20：grok、gemini 的 argv 不含 plan mode 旗標', () => {
  for (const r of ['grok', 'gemini'] as const) {
    const a = buildInvocation(ch(r, 'sub', 'm', 'e'), undefined, 'P', F).argv.join(' ')
    expect(a).not.toContain('--mode plan')
    expect(a).not.toContain('--permission-mode plan')
  }
})

// 自訂 CLI（R19f–R19i 的純函式版）
test('R19f：custom ["x","--model","{model}"]、model m1 → x --model m1', () => {
  const inv = buildInvocation(ch('x', 'api', 'm1'), cu({ api: ['x', '--model', '{model}'] }), 'P', F)
  expect(inv.argv).toEqual(['x', '--model', 'm1'])
  expect(inv.applied).toEqual({ model: 'm1' })
})
test('R19g：custom ["x","--model","{model}","y"]、無 model → x y', () => {
  const inv = buildInvocation(ch('x', 'api'), cu({ api: ['x', '--model', '{model}', 'y'] }), 'P', F)
  expect(inv.argv).toEqual(['x', 'y'])
  expect(inv.applied).toEqual({})
})
test('R19h：custom ["x","run","{model}"]、無 model → x run', () => {
  expect(buildInvocation(ch('x', 'api'), cu({ api: ['x', 'run', '{model}'] }), 'P', F).argv).toEqual(['x', 'run'])
})
test('R19i：custom ["x","--effort","{effort}","y"]、無 effort → x y', () => {
  expect(buildInvocation(ch('x', 'api'), cu({ api: ['x', '--effort', '{effort}', 'y'] }), 'P', F).argv).toEqual(['x', 'y'])
})
test('R19f：custom sub 以 api_key_env 做 env -u 前置', () => {
  const inv = buildInvocation(ch('x', 'sub', 'm1'), cu({ sub: ['x', '--model', '{model}'], api_key_env: 'MY_KEY' }), 'P', F)
  expect(inv.argv).toEqual(['env', '-u', 'MY_KEY', 'x', '--model', 'm1'])
})
test('R19：custom argv[0] 永不移除；前一元素是 argv[0] 時不連帶移除', () => {
  expect(buildInvocation(ch('x', 'api'), cu({ api: ['-x', '{model}'] }), 'P', F).argv).toEqual(['-x'])
})
test('R19d：prompt 為 arg 時代入後不再掃描（content 內的 {model} 不變）', () => {
  const inv = buildInvocation(ch('x', 'api', 'm1'), cu({ api: ['x', '{prompt}', '{model}'], prompt: 'arg' }), 'see {model}', F)
  expect(inv.argv).toEqual(['x', 'see {model}', 'm1'])
})
test('R19e：prompt 為 file 時 {prompt_file} 換成路徑、內容寫入 promptFile', () => {
  const inv = buildInvocation(ch('x', 'api'), cu({ api: ['x', '{prompt_file}'], prompt: 'file' }), 'C', F)
  expect(inv.argv).toEqual(['x', '/io/prompt.md'])
  expect(inv.promptFile).toBe('C')
  expect(inv.input).toBeUndefined()
})
test('R19c：prompt 為 stdin 時 input 為內容', () => {
  expect(buildInvocation(ch('x', 'api'), cu({ api: ['x'] }), 'C', F).input).toBe('C')
})
test('R19t：custom 沒有該計費的 argv → throw', () => {
  expect(() => buildInvocation(ch('x', 'api'), cu({ sub: ['x'] }), 'P', F)).toThrow()
})
