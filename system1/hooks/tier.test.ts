import { test, expect } from 'claude-code/testing'

import { API_URL, buildTierRequest, parseTier } from './reviewer-tier'

const ans = (v: unknown) => JSON.stringify({ answers: { needs_deep_reasoning: { noul: v } } })

test('R32d：API_URL', () => {
  expect(API_URL).toBe('https://api.typesafe.ai/v1/systemone')
})

test('R32b：state 只有任務類型、目的、條目數、內容長度', () => {
  const r = buildTierRequest({ kind: 'discussion', purpose: 'P1', item_count: 0, content_length: 5 }) as any
  expect(r.model).toBe('jev-latest')
  expect(r.state).toEqual({ kind: 'discussion', purpose: 'P1', item_count: 0, content_length: 5 })
})

test('R32c：questions 只有一題 noul', () => {
  const q = (buildTierRequest({ kind: 'cold_read', purpose: 'p', item_count: 1, content_length: 1 }) as any).questions
  expect(Object.keys(q)).toHaveLength(1)
  expect(Object.values(q)[0]).toMatchObject({ type: 'noul' })
})

test('R30：parseTier 0.5 → deep；R30b：0.49 → fast', () => {
  expect(parseTier(ans(0.5))).toBe('deep')
  expect(parseTier(ans(0.49))).toBe('fast')
  expect(parseTier(ans(0.9))).toBe('deep')
  expect(parseTier(ans(0))).toBe('fast')
})

test('R31d：parseTier 格式不符 → null', () => {
  for (const t of ['{}', 'not json', ans(1.1), ans(-0.1), ans('0.9'), ans(null), '{"answers":{}}', 'null']) expect(parseTier(t)).toBeNull()
})
