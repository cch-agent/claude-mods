import { test, expect } from 'claude-code/testing'

import { addApproved, applyChoice, customNames, parseArgs, parseLayer, resolveSettings } from './reviewer-config'
import { formatTable } from './reviewer-status'

const PATHS = { global: '/g/reviewer.json', project: '/p/reviewer.json' }
const res = (g: Record<string, unknown>, p: Record<string, unknown> = {}) => resolveSettings(g, p, PATHS)
const MY = { sub: ['m', '{prompt}'], prompt: 'arg' }

test('parseLayer：undefined → 空物件；壞 JSON 與非物件 → 錯誤含檔名與路徑', () => {
  expect(parseLayer(undefined, '/x', '全域檔')).toEqual({ ok: true, raw: {} })
  for (const t of ['{', '[]', 'null', '3']) {
    const r = parseLayer(t, '/x/reviewer.json', '專案檔')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('專案檔 /x/reviewer.json')
  }
})

test('resolveSettings：預設 codex、sub；只有 custom 也一樣', () => {
  const r = res({ custom: { mycli: MY } })
  expect(r.ok && r.settings).toMatchObject({ reviewer: 'codex', billing: 'sub', projectEffective: false })
})

test('resolveSettings：專案只寫 billing 保留全域 model；寫 reviewer 不沿用 model', () => {
  const g = { reviewer: 'codex', model: 'm1' }
  const a = res(g, { billing: 'api' })
  expect(a.ok && a.settings.model).toBe('m1')
  expect(a.ok && a.settings.projectEffective).toBe(true)
  const b = res(g, { reviewer: 'grok' })
  expect(b.ok && b.settings.model).toBeUndefined()
  const c = res(g, { reviewer: 'grok', model: 'z' })
  expect(c.ok && c.settings.model).toBe('z')
})

test('resolveSettings：專案檔的其他鍵不讀也不驗證', () => {
  const r = res({}, { custom: 5, tiers: 'x', approved_api_projects: 3 })
  expect(r.ok && r.settings.custom).toEqual({})
  expect(r.ok && r.settings.projectEffective).toBe(false)
})

test('resolveSettings：不合法的值回報檔別、路徑、鍵名', () => {
  const bads: [Record<string, unknown>, Record<string, unknown>, string[]][] = [
    [{ reviewer: 'foo' }, {}, ['全域檔', '/g/reviewer.json', 'reviewer']],
    [{ billing: 'free' }, {}, ['全域檔', 'billing']],
    [{ model: '' }, {}, ['全域檔', 'model']],
    [{}, { billing: 'free' }, ['專案檔', '/p/reviewer.json', 'billing']],
    [{}, { reviewer: 'x' }, ['專案檔', 'reviewer']],
    [{ custom: { codex: MY } }, {}, ['custom.codex']],
    [{ custom: { a: { sub: [], prompt: 'arg' } } }, {}, ['custom.a.sub']],
    [{ custom: { a: { sub: ['-x', '{prompt}'], prompt: 'arg' } } }, {}, ['custom.a.sub']],
    [{ custom: { a: { sub: ['a=b', '{prompt}'], prompt: 'arg' } } }, {}, ['custom.a.sub']],
    [{ custom: { a: { sub: ['{model}', '{prompt}'], prompt: 'arg' } } }, {}, ['custom.a.sub']],
    [{ custom: { a: { sub: ['a'], prompt: 'arg' } } }, {}, ['{prompt}']],
    [{ custom: { a: { sub: ['a'], prompt: 'file' } } }, {}, ['{prompt_file}']],
    [{ custom: { a: { sub: ['a'], prompt: 'x' } } }, {}, ['custom.a.prompt']],
    [{ custom: { a: { sub: ['a'], prompt: 'stdin', api_key_env: '1X' } } }, {}, ['api_key_env']],
    [{ approved_api_projects: 'x' }, {}, ['approved_api_projects']],
    [{ tiers: { codex: { slow: {} } } }, {}, ['tiers.codex.slow']],
    [{ tiers: { codex: { fast: { model: 3 } } } }, {}, ['tiers.codex.fast.model']],
  ]
  for (const [g, p, parts] of bads) {
    const r = res(g, p)
    expect(r.ok).toBe(false)
    if (!r.ok) for (const s of parts) expect(r.error).toContain(s)
  }
})

test('resolveSettings：全域 custom 名稱可作為 reviewer；stdin 不要求佔位', () => {
  const r = res({ reviewer: 'a', custom: { a: { sub: ['a'], prompt: 'stdin' } } })
  expect(r.ok && r.settings.reviewer).toBe('a')
})

test('parseArgs：各形狀', () => {
  expect(parseArgs('')).toEqual({ show: true })
  expect(parseArgs('grok sub')).toEqual({ show: false, reviewer: 'grok', billing: 'sub', project: false })
  expect(parseArgs('--project grok api m1')).toEqual({ show: false, reviewer: 'grok', billing: 'api', model: 'm1', project: true })
  expect('error' in parseArgs('grok')).toBe(true)
  expect('error' in parseArgs('a b c d')).toBe(true)
  expect('error' in parseArgs('a b --x')).toBe(true)
})

test('customNames：容忍其他鍵不合法', () => {
  expect(customNames({ custom: { a: 1, b: 2 }, billing: 'zzz' })).toEqual(['a', 'b'])
  expect(customNames({ custom: 'x' })).toEqual([])
})

test('applyChoice：其他鍵照抄、無 model 刪 model 鍵、不改輸入', () => {
  const raw = { model: 'm', tiers: { a: 1 } }
  expect(applyChoice(raw, 'grok', 'api')).toEqual({ reviewer: 'grok', billing: 'api', tiers: { a: 1 } })
  expect(applyChoice(raw, 'grok', 'api', 'z').model).toBe('z')
  expect(raw.model).toBe('m')
})

test('addApproved：只動 approved_api_projects、不重複', () => {
  expect(addApproved({}, '/r')).toEqual({ approved_api_projects: ['/r'] })
  expect(addApproved({ x: 1, approved_api_projects: ['/p'] }, '/r')).toEqual({ x: 1, approved_api_projects: ['/p', '/r'] })
  expect(addApproved({ approved_api_projects: ['/r'] }, '/r')).toEqual({ approved_api_projects: ['/r'] })
})

test('formatTable：每行一家', () => {
  const v = { ok: true } as const
  const t = formatTable([{ name: 'x', status: { sub: v, api: { ok: false, reason: '缺 K' } } }])
  expect(t).toBe('- x：sub 可用、api 不可用（缺 K）')
})
