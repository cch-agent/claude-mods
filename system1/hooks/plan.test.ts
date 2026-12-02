import { test, expect } from 'claude-code/testing'

import {
  validateSpec,
  flagSuspicious,
  validateColdRead,
  appendColdRead,
  roundState,
  formatReport,
  makeSpecId,
  isGuardedSpecPath,
  type Checks,
  type Spec,
} from './plan'

const goodInput = () => ({
  slug: 'x',
  intent: '空字串不再丟錯',
  requirements: [
    { id: 'R1', text: 'extract("") 回傳 []', verify_by: 'test' },
    { id: 'R2a', text: '不修改 foo.ts', verify_by: 'agent' },
  ],
  out_of_scope: ['重構'],
})
const errorsOf = (i: unknown) => {
  const r = validateSpec(i)
  return r.ok ? [] : r.errors
}

test('validateSpec：合法輸入', () => {
  const r = validateSpec(goodInput())
  expect(r.ok).toBe(true)
  const withOq = { ...goodInput(), open_questions: [{ req_id: 'R1', question: 'q', options: ['a', 'b'], recommended: 1, why: 'w' }] }
  expect(validateSpec(withOq).ok).toBe(true)
})

test('validateSpec：各種 schema 錯誤', () => {
  expect(validateSpec(null).ok).toBe(false)
  expect(errorsOf({ ...goodInput(), intent: '' }).join()).toContain('intent')
  const { intent: _i, ...noIntent } = goodInput()
  expect(errorsOf(noIntent).join()).toContain('intent')
  expect(errorsOf({ ...goodInput(), requirements: [] }).join()).toContain('requirements')
  expect(errorsOf({ ...goodInput(), requirements: [{ id: 'X1', text: 't', verify_by: 'test' }] }).join()).toContain('id')
  expect(errorsOf({ ...goodInput(), requirements: [{ id: 'R1', text: 't', verify_by: 'test' }, { id: 'R1', text: 't', verify_by: 'test' }] }).join()).toContain('重複')
  expect(errorsOf({ ...goodInput(), requirements: [{ id: 'R1', text: 't', verify_by: 'human' }] }).join()).toContain('verify_by')
  expect(errorsOf({ ...goodInput(), out_of_scope: 'x' }).join()).toContain('out_of_scope')
  expect(errorsOf({ ...goodInput(), out_of_scope: [1] }).join()).toContain('out_of_scope')
})

test('validateSpec：open_questions 格式與 req_id', () => {
  const oq = (o: object) => ({ ...goodInput(), open_questions: [{ req_id: 'R1', question: 'q', options: ['a', 'b'], recommended: 0, why: 'w', ...o }] })
  expect(errorsOf(oq({ req_id: 'R9' })).join()).toContain('req_id')
  expect(errorsOf(oq({ options: ['a'] })).join()).toContain('options')
  expect(errorsOf(oq({ options: ['a', 'b', 'c', 'd', 'e'] })).join()).toContain('options')
  expect(errorsOf(oq({ options: ['a', 2] })).join()).toContain('options')
  expect(errorsOf(oq({ recommended: 2 })).join()).toContain('recommended')
  expect(errorsOf(oq({ recommended: -1 })).join()).toContain('recommended')
  expect(errorsOf(oq({ recommended: 0.5 })).join()).toContain('recommended')
  expect(errorsOf(oq({ question: '' })).join()).toContain('question')
  expect(errorsOf({ ...goodInput(), open_questions: 'x' }).join()).toContain('open_questions')
  // 多個錯誤一次回報
  expect(errorsOf({ ...goodInput(), intent: '', out_of_scope: 1 }).length).toBe(2)
})

test('validateSpec：多餘欄位丟掉', () => {
  const r = validateSpec({
    ...goodInput(),
    requirements: [{ id: 'R1', text: 't', verify_by: 'test', verdict: 'pass', extra: 1 }],
    open_questions: [{ req_id: 'R1', question: 'q', options: ['a', 'b'], recommended: 0, why: 'w', verdict: 'fail' }],
  })
  expect(r.ok).toBe(true)
  if (r.ok) {
    expect(r.value.requirements[0]).toEqual({ id: 'R1', text: 't', verify_by: 'test' })
    expect(r.value.open_questions?.[0]).toEqual({ req_id: 'R1', question: 'q', options: ['a', 'b'], recommended: 0, why: 'w' })
  }
})

test('flagSuspicious：連接詞、指代詞、長句', () => {
  expect(flagSuspicious('新增檢查且更新文件')).toEqual(['conjunction:且'])
  expect(flagSuspicious('改 a 以及 b')).toEqual(['conjunction:以及'])
  expect(flagSuspicious('改 a 並且改 b')).toEqual(['conjunction:並且'])
  expect(flagSuspicious('改 a 並改 b')).toEqual(['conjunction:並'])
  expect(flagSuspicious('同時處理 a')).toEqual(['conjunction:同時'])
  expect(flagSuspicious('add a, and add b')).toEqual(['conjunction:, and'])
  expect(flagSuspicious('照剛才說的做')).toEqual(['pronoun:剛才'])
  expect(flagSuspicious('依上述規則')).toContain('pronoun:上述')
  expect(flagSuspicious('這個函式要改')).toContain('pronoun:這個')
  expect(flagSuspicious('該函式要改')).toEqual(['pronoun:該'])
  expect(flagSuspicious('see above')).toEqual(['pronoun:above'])
  expect(flagSuspicious('a'.repeat(81))).toEqual(['long:81'])
  expect(flagSuspicious('a'.repeat(80))).toEqual([])
})

test('flagSuspicious：正常句不誤標', () => {
  expect(flagSuspicious('extract("") 回傳空陣列')).toEqual([])
  expect(flagSuspicious('函式應該回傳 0')).toEqual([]) // 「應該」不是指代詞
  expect(flagSuspicious('about the abode')).toEqual([])
  expect(flagSuspicious('register.ts 的 decideModel 在 0.35 時回傳 null')).toEqual([])
})

const checks = (o: Partial<Checks>): Checks => ({ round: 1, revision: 1, agent: 'a1', layer2: {}, ...o })

test('roundState：首送、同 agent 累加、換 agent 重算且無上限', () => {
  expect(roundState(undefined, 'a1')).toEqual({ round: 1, revision: 1 })
  expect(roundState(checks({ round: 1 }), 'a1')).toEqual({ round: 2, revision: 1 })
  expect(roundState(checks({ round: 3 }), 'a1')).toEqual({ round: 4, revision: 1 })
  expect(roundState(checks({ round: 9, revision: 5 }), 'a1')).toEqual({ round: 10, revision: 5 })
  expect(roundState(checks({ round: 3, revision: 1 }), 'a2')).toEqual({ round: 1, revision: 2 })
  expect(roundState(checks({ round: 1, revision: 3 }), 'a2')).toEqual({ round: 1, revision: 4 })
})

const spec = (o: Partial<Spec> = {}): Spec => ({
  schema: 1,
  id: '20261013-1530-x',
  status: 'draft',
  created_at: '2026-10-13T15:30:00Z',
  intent: 'i',
  requirements: [
    { id: 'R1', text: '第一條', verify_by: 'test' },
    { id: 'R2', text: '第二條', verify_by: 'diff' },
    { id: 'R3', text: '第三條', verify_by: 'agent' },
    { id: 'R4', text: '第四條', verify_by: 'agent' },
  ],
  out_of_scope: [],
  open_questions: [{ req_id: 'R4', question: '上限多少？', options: ['10', '20'], recommended: 1, why: '簡報沒寫' }],
  checks: checks({ round: 1, layer2: { R1: ['conjunction:且'], R2: [] } }),
  ...o,
})

test('formatReport：排序、標記與指示句', () => {
  const r = formatReport(spec())
  expect(r.indexOf('待問題目')).toBeGreaterThan(-1)
  expect(r.indexOf('待問題目')).toBeLessThan(r.indexOf('第 2 層標記'))
  expect(r).toContain('R4：上限多少？')
  expect(r).toContain('R1：conjunction:且')
  expect(r).not.toContain('R2：') // 空標記不列
  expect(r).toContain('帶 spec_id 再送出')
  expect(r).toContain('第 2 層標記只是提示，判定為誤報可保留')
  expect(r).not.toContain('已達重寫上限')
  expect(r).not.toContain('不再提問')
  expect(r).not.toContain('第 3 層')
})

test('formatReport：無標記 → 全部通過（R12、R12b、R13）', () => {
  const r = formatReport(spec({ open_questions: [], checks: checks({ layer2: { R1: [] } }) }))
  expect(r).toContain('全部通過')
  expect(r).not.toContain('已達重寫上限')
  expect(r).not.toContain('第 3 層')
})

test('formatReport：有未列入 open_questions 的標記 → 不含全部通過（R14）', () => {
  expect(formatReport(spec({ open_questions: [], checks: checks({ layer2: { R1: ['long:81'] } }) }))).not.toContain('全部通過')
  // 標記條目都已列入 open_questions → 全部通過
  const asked = spec({ open_questions: [{ req_id: 'R1', question: 'q', options: ['a', 'b'], recommended: 0, why: 'w' }], checks: checks({ layer2: { R1: ['long:81'] } }) })
  expect(formatReport(asked)).toContain('全部通過')
})

test('validateSpec：verify_by diff 合法、jev 正規化為 diff、未知值報錯（R16–R18）', () => {
  const one = (vb: string) => ({ ...goodInput(), requirements: [{ id: 'R1', text: 't', verify_by: vb }] })
  expect(validateSpec(one('diff')).ok).toBe(true)
  const r = validateSpec(one('jev'))
  expect(r.ok).toBe(true)
  if (r.ok) expect(r.value.requirements[0]!.verify_by).toBe('diff')
  expect(errorsOf(one('foo')).join()).toContain('verify_by 須為 test／diff／agent')
})

const coldInput = (o: object = {}) => ({
  spec_id: 's1',
  round: 1,
  comments: [{ text: 'c1', disposition: 'rebut', reason: 'r' }],
  unresolved: [{ text: 'u', reviewer_argument: 'u1', claude_argument: 'v1' }],
  ...o,
})

test('validateColdRead：合法與各種錯誤', () => {
  const r = validateColdRead(coldInput())
  expect(r.ok).toBe(true)
  if (r.ok) expect(r.value).toEqual(coldInput())
  expect(validateColdRead(coldInput({ comments: [], unresolved: [] })).ok).toBe(true)
  expect(validateColdRead(null).ok).toBe(false)
  const errs = (o: object) => { const x = validateColdRead(coldInput(o)); return x.ok ? '' : x.errors.join() }
  expect(errs({ spec_id: '' })).toContain('spec_id')
  expect(errs({ round: 0 })).toContain('round')
  expect(errs({ round: 1.5 })).toContain('round')
  expect(errs({ round: '1' })).toContain('round')
  expect(errs({ comments: 'x' })).toContain('comments')
  expect(errs({ comments: [{ text: 'c', disposition: 'nope', reason: 'r' }] })).toContain('disposition')
  expect(errs({ comments: [{ text: '', disposition: 'replan', reason: 'r' }] })).toContain('text')
  expect(errs({ comments: [{ text: 'c', disposition: 'replan' }] })).toContain('reason')
  expect(errs({ unresolved: [{ text: 'u', reviewer_argument: 'a' }] })).toContain('claude_argument')
  expect(errs({ unresolved: 1 })).toContain('unresolved')
  for (const d of ['edit_brief', 'replan', 'rebut']) expect(validateColdRead(coldInput({ comments: [{ text: 'c', disposition: d, reason: '' }] })).ok).toBe(true)
})

test('appendColdRead：只增不改、記下規格版次、不動其他欄位', () => {
  const base = spec({ checks: checks({ round: 2, revision: 3, agent: 'a9', layer2: { R1: [] } }) })
  const snapshot = JSON.stringify(base)
  const v = coldInput() as { spec_id: string; round: number; comments: never[]; unresolved: never[] }
  const once = appendColdRead(base, v, '2026-11-30T00:00:00Z')
  expect(JSON.stringify(base)).toBe(snapshot) // 不改傳入物件
  expect(once.checks.cold_read).toEqual([{ round: 1, spec_round: 2, spec_revision: 3, at: '2026-11-30T00:00:00Z', comments: v.comments, unresolved: v.unresolved }])
  expect(once.status).toBe('draft')
  expect(once.checks.round).toBe(2)
  expect(once.checks.revision).toBe(3)
  expect(once.checks.agent).toBe('a9')
  // 同為第 1 輪的兩筆並存
  const twice = appendColdRead(once, { ...v, comments: [{ text: 'c2', disposition: 'replan', reason: '' }] as never[] }, '2026-11-30T00:01:00Z')
  expect(twice.checks.cold_read!.length).toBe(2)
  expect(JSON.stringify(twice.checks.cold_read)).toContain('c2')
  expect(JSON.stringify(twice.checks.cold_read)).toContain('c1')
})

test('makeSpecId：格式、清理 slug、撞名', () => {
  const now = new Date('2026-10-13T15:30:45Z')
  expect(makeSpecId(now, 'extract-empty', new Set())).toBe('20261013-1530-extract-empty')
  expect(makeSpecId(now, 'Extract Empty!!', new Set())).toBe('20261013-1530-extract-empty')
  expect(makeSpecId(now, '../../Etc/Passwd', new Set())).toBe('20261013-1530-etc-passwd')
  expect(makeSpecId(now, '中文', new Set())).toBe('20261013-1530-spec')
  expect(makeSpecId(now, '', new Set())).toBe('20261013-1530-spec')
  expect(makeSpecId(now, 'a'.repeat(60), new Set())).toBe(`20261013-1530-${'a'.repeat(40)}`)
  const taken = new Set(['20261013-1530-x'])
  expect(makeSpecId(now, 'x', taken)).toBe('20261013-1530-x-2')
  taken.add('20261013-1530-x-2')
  expect(makeSpecId(now, 'x', taken)).toBe('20261013-1530-x-3')
  expect(makeSpecId(new Date('2026-01-02T03:04:00Z'), 'x', new Set())).toBe('20260102-0304-x')
})

test('isGuardedSpecPath', () => {
  const top = '/repo'
  expect(isGuardedSpecPath('/repo/context/specs/a.json', top)).toBe(true)
  expect(isGuardedSpecPath('/repo/context/specs/20261013-1530-x-2.json', '/repo/')).toBe(true)
  // 不分大小寫（macOS）
  expect(isGuardedSpecPath('/repo/Context/Specs/x.json', top)).toBe(true)
  expect(isGuardedSpecPath('/Repo/context/specs/x.json', top)).toBe(true)
  expect(isGuardedSpecPath('/repo/Context/Specs/sub/x.json', top)).toBe(false)
  expect(isGuardedSpecPath('/repo/context/specs/README.md', top)).toBe(false)
  expect(isGuardedSpecPath('/repo/context/specs/sub/a.json', top)).toBe(false)
  expect(isGuardedSpecPath('/repo/context/specs/.json', top)).toBe(false)
  expect(isGuardedSpecPath('/repo/context/progress.md', top)).toBe(false)
  expect(isGuardedSpecPath('/repo/context/specs/../a.json', top)).toBe(false)
  expect(isGuardedSpecPath('/repo/x/../context/specs/a.json', top)).toBe(false)
  expect(isGuardedSpecPath('/other/context/specs/a.json', top)).toBe(false)
  expect(isGuardedSpecPath('/repository/context/specs/a.json', top)).toBe(false)
  expect(isGuardedSpecPath('/repo/sub/context/specs/a.json', top)).toBe(false)
})
