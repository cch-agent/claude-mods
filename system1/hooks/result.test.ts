import { test, expect } from 'claude-code/testing'

import { formatFailure, formatInputError, formatSuccess, judge, maskSecrets, tail } from './reviewer-result'
import type { Choice } from './reviewer-types'

const c: Choice = { reviewer: 'grok', billing: 'sub', source: 'settings' }

const J: [string, 'cold_read' | 'discussion' | 'code_review', string, boolean][] = [
  ['R34b：discussion、輸出空白 → 失敗', 'discussion', '  \n ', false],
  ['R34c：cold_read、輸出 B 無結論 → 失敗', 'cold_read', 'B', false],
  ['R34d：cold_read、末行結論：同意 → 成功', 'cold_read', 'B\n結論：同意\n', true],
  ['R34e：cold_read、末行結論：仍有意見 → 成功', 'cold_read', 'B\n結論：仍有意見', true],
  ['R34f：discussion、B 無結論 → 成功', 'discussion', 'B', true],
  ['R34g：code_review、B 無結論 → 成功', 'code_review', 'B', true],
  ['R34z：cold_read、結論：同意之後另有非空行 x → 失敗', 'cold_read', '結論：同意\nx', false],
]
for (const [name, kind, out, ok] of J) test(name, () => expect(judge(kind, out).ok).toBe(ok))

test('R31：maskSecrets 長的先換、空值略過、全部出現處', () => {
  expect(maskSecrets('a sk-abc-long b sk-abc c sk-abc', ['sk-abc', '', 'sk-abc-long'])).toBe('a *** b *** c ***')
})

test('R31：tail 取末段、短文字原樣', () => {
  expect(tail('abcdef', 3)).toBe('def')
  expect(tail('ab', 3)).toBe('ab')
  expect(tail('x'.repeat(5000)).length).toBe(2000)
})

test('R33：formatSuccess 含審查者、計費、model、輸出', () => {
  const s = formatSuccess(c, { model: 'm1', effort: 'high' }, 'B')
  for (const w of ['grok', 'sub', 'm1', 'high', 'B']) expect(s).toContain(w)
})

test('R33：formatSuccess 無 model 標示 CLI 預設', () => {
  expect(formatSuccess(c, {}, 'B')).toContain('CLI 預設')
})

test('R33b：formatFailure 以「審查失敗：」開頭並含輸出末段', () => {
  const s = formatFailure('退出碼 1', 'quota exceeded', undefined)
  expect(s.startsWith('審查失敗：')).toBe(true)
  expect(s).toContain('quota exceeded')
})

test('formatInputError 以「錯誤：」開頭', () => {
  expect(formatInputError('x').startsWith('錯誤：')).toBe(true)
})
