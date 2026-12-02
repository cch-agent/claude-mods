import type { Register } from 'claude-code'

import {
  DISPOSITIONS,
  VERIFY_BY,
  appendColdRead,
  clearsPin,
  flagSuspicious,
  formatReport,
  isGuardedSpecPath,
  makeSpecId,
  roundState,
  validateColdRead,
  validateSpec,
  type Checks,
  type Spec,
} from './plan'
import { PLANNER_PROMPT, SPEC_TAIL } from './prompts'
import { reviewerCommand } from './reviewer-slash'
import { RUN_DESCRIPTION, RUN_SCHEMA, runReviewer } from './reviewer-tool'
import { SPEC_ID_RE, bumpPinEpoch, getRoot, resetPin, listSpecFiles, readSpec, withSpecWrite, specsDir, writeSpec, type State } from './spec-store'

const SUBMIT = 'mcp__system1__submit_plan'
const CONFIRM = 'mcp__system1__confirm_plan'
const RECORD = 'mcp__system1__record_cold_read'
const RUN = 'mcp__system1__run_reviewer'
const GUARDED_TOOLS = ['Write', 'Edit', 'NotebookEdit'] as const

// skill 名稱（含 plugin 前綴）含 grill 或 plan 即視為需要收尾拆題的規格類 skill，不分大小寫
export const isSpecSkill = (skill: string) => /grill|plan/i.test(skill)

const SUBMIT_SCHEMA = {
  type: 'object',
  properties: {
    spec_id: { type: 'string', description: '修改既有規格時帶上；第一次送出不要帶' },
    slug: { type: 'string', description: '英數與連字號的短名稱，用於組成 spec id' },
    intent: { type: 'string', description: '一句話本意' },
    requirements: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'R1、R2…（可加一個小寫字母後綴）' },
          text: { type: 'string' },
          verify_by: { type: 'string', enum: [...VERIFY_BY] },
        },
        required: ['id', 'text', 'verify_by'],
      },
    },
    out_of_scope: { type: 'array', items: { type: 'string' } },
    supersedes: { type: 'array', items: { type: 'string' }, description: '填簡報「取代的舊規格」列出的 spec id；寫「無」時帶 []' },
    open_questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          req_id: { type: 'string' },
          question: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
          recommended: { type: 'integer' },
          why: { type: 'string' },
        },
        required: ['req_id', 'question', 'options', 'recommended', 'why'],
      },
    },
  },
  required: ['slug', 'intent', 'requirements', 'out_of_scope'],
}

const CONFIRM_SCHEMA = {
  type: 'object',
  properties: {
    spec_ids: { type: 'array', items: { type: 'string' }, description: '要確認的規格 id；一次確認多份時全部列入' },
    spec_id: { type: 'string', description: '確認單一規格時可用；多份請用 spec_ids' },
  },
}

const RECORD_SCHEMA = {
  type: 'object',
  properties: {
    spec_id: { type: 'string', description: '被冷讀的規格 id' },
    round: { type: 'integer', description: '冷讀輪次（從 1 起）' },
    comments: {
      type: 'array',
      description: '審查者本輪提出的意見與處置',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string', description: '審查者的意見' },
          disposition: { type: 'string', enum: [...DISPOSITIONS] },
          reason: { type: 'string', description: '處置理由' },
        },
        required: ['text', 'disposition', 'reason'],
      },
    },
    unresolved: {
      type: 'array',
      description: '本輪結束仍未達成同意的項目，附雙方論點',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          reviewer_argument: { type: 'string' },
          claude_argument: { type: 'string' },
        },
        required: ['text', 'reviewer_argument', 'claude_argument'],
      },
    },
  },
  required: ['spec_id', 'round', 'comments', 'unresolved'],
}

// 路徑落點：往上找第一個存在的祖先取 realPath，再接上不存在的剩餘段。
// 剩餘段含 `..` 時回 'unsafe'（無法判斷落點，呼叫端視為受保護）；無法解析回 undefined。
const placed = async ($: any, path: string): Promise<string | 'unsafe' | undefined> => {
  const abs = path.startsWith('/') ? path : `${(await $.session.cwd()).replace(/\/$/, '')}/${path}`
  const segs = abs.split('/').filter((x: string) => x !== '' && x !== '.')
  const rest: string[] = []
  while (true) {
    const cur = '/' + segs.join('/')
    const st = await $.fs.stat(cur, { resolve: true }).catch(() => undefined)
    if (st?.realPath) {
      if (rest.includes('..')) return 'unsafe'
      const base = (st.realPath as string).replace(/\/$/, '')
      return rest.length ? `${base}/${rest.join('/')}` : base
    }
    if (segs.length === 0) return undefined
    rest.unshift(segs.pop()!)
  }
}


export const register: Register = on => {
  const state: State = { root: undefined, written: { seq: 0, id: '', report: '' } }

  const textResult = (text: string) => ({ result: text })

  on('session.start', async ($, e, next) => {
    // 三個註冊各自獨立，一個失敗不連帶其他
    try {
      await $.tool.register({
        name: 'submit_plan',
        description:
          '送出需求拆題後的規格（唯一寫入路徑）：檢查格式與條目品質、寫入 context/specs/<id>.json，回傳檢查報告。只給 system1:planner 使用。',
        inputSchema: SUBMIT_SCHEMA,
        isDeferred: false,
      })
    } catch {
      // 略過
    }
    try {
      await $.tool.register({
        name: 'confirm_plan',
        description: '請使用者一次確認一或多份規格（spec_ids），只問一次；確認後狀態改為 confirmed。也可用來把誤標 superseded 的規格改回 confirmed。',
        inputSchema: CONFIRM_SCHEMA,
        isDeferred: false,
      })
    } catch {
      // 略過
    }
    try {
      await $.tool.register({
        name: 'record_cold_read',
        description: '記錄一輪審查者冷讀的意見、處置與未達成同意的項目，寫入規格的 checks.cold_read（只增不改）；審查者資訊由規格已固定的 checks.reviewer 帶入。主 session 每輪冷讀後呼叫。',
        inputSchema: RECORD_SCHEMA,
        isDeferred: false,
      })
    } catch {
      // 略過
    }
    try {
      await $.tool.register({
        name: 'run_reviewer',
        description: RUN_DESCRIPTION,
        inputSchema: RUN_SCHEMA,
        isDeferred: false,
      })
    } catch {
      // 略過
    }
    try {
      await $.command.register({
        name: 'reviewer',
        description: '查看或切換審查者與計費方式（codex、grok、gemini 或自訂 CLI；sub 或 api）',
        argumentHint: '[<家> <sub|api> [model] [--project]]',
      })
    } catch {
      // 略過
    }
    try {
      await $.agent.register({
        name: 'planner',
        description: '把需求簡報拆成原子、可驗證的規格條目並送出檢查（grilling 收尾拆題時使用，傳入需求簡報路徑）。',
        prompt: PLANNER_PROMPT,
        tools: ['Read', 'Bash', SUBMIT],
        model: 'opus',
        maxTurns: 40,
      })
    } catch {
      // 略過
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // planner 必須在前景跑，Agent 工具才會等到它結束，hook 才附得上摘要
  on('agent.spawn', ($, e, next) => (e.subagentType === 'system1:planner' ? next({ ...e, background: false }) : next(e))).catch(
    ($, e, next) => next(e),
  )

  on('tool.call', { tool: SUBMIT }, async ($, e: any, next) => {
    const input = {
      spec_id: e.spec_id,
      slug: e.slug,
      intent: e.intent,
      requirements: e.requirements,
      out_of_scope: e.out_of_scope,
      supersedes: e.supersedes,
      open_questions: e.open_questions,
    }
    const v = validateSpec(input)
    if (!v.ok) return textResult(`格式錯誤，未寫入：\n${v.errors.map(x => `- ${x}`).join('\n')}\n請修正後重送。`)
    const root = await getRoot($, state)
    return withSpecWrite(async () => {
      const files = await listSpecFiles($, root)
      const existing = new Set(files.map(f => f.name.replace(/\.json$/, '')))

      let prev: Spec | null = null
      let id: string
      if (v.value.spec_id !== undefined) {
        if (!SPEC_ID_RE.test(v.value.spec_id)) return textResult('spec_id 格式不符，未寫入。')
        prev = await readSpec($, root, v.value.spec_id)
        if (!prev) return textResult(`找不到 spec_id ${v.value.spec_id}，未寫入。第一次送出請不要帶 spec_id。`)
        id = v.value.spec_id
      } else {
        id = makeSpecId(new Date(await $.clock.now()), v.value.slug, existing)
      }

      const agentKey: string = e.agentId ?? 'main'
      const st = roundState(prev?.checks, agentKey)

      const layer2: Record<string, string[]> = {}
      for (const r of v.value.requirements) layer2[r.id] = flagSuspicious(r.text)
      const checks: Checks = { round: st.round, revision: st.revision, agent: agentKey, layer2 }
      if (prev?.checks.cold_read) checks.cold_read = prev.checks.cold_read // 冷讀紀錄只增不改，重送時帶過
      // 固定的審查者只在 draft 重送時帶過；非 draft 的規格重送視為重新開始，寫入成功後作廢進行中的固定
      const carryPin = prev?.status === 'draft' && prev.checks.reviewer !== undefined
      if (carryPin) checks.reviewer = prev!.checks.reviewer

      // 狀態、時間、base_commit、checks 一律由 mod 決定；修改過的規格（含 confirmed）回到 draft
      const spec: Spec = {
        schema: 1,
        id,
        status: 'draft',
        created_at: prev?.created_at ?? new Date(await $.clock.now()).toISOString(),
        intent: v.value.intent,
        requirements: v.value.requirements,
        out_of_scope: v.value.out_of_scope,
        open_questions: v.value.open_questions ?? [],
        checks,
      }
      const supersedes = v.value.supersedes ?? prev?.supersedes
      if (supersedes !== undefined) spec.supersedes = supersedes
      if (next.signal.aborted) return textResult('呼叫已中斷，未寫入。')
      await writeSpec($, root, id, spec)
      if (clearsPin(prev)) bumpPinEpoch(id)
      const report = formatReport(spec)
      state.written = { seq: state.written.seq + 1, id, report }
      return textResult(report)
    })
  }).catch(($, e, next) => (next.called ? next(e) : { result: 'submit_plan 內部錯誤，未寫入。' }))

  on('tool.call', { tool: CONFIRM }, async ($, e: any, next) => {
    const raw: unknown[] = [...(Array.isArray(e.spec_ids) ? e.spec_ids : []), ...(typeof e.spec_id === 'string' && e.spec_id ? [e.spec_id] : [])]
    const ids = [...new Set(raw.filter((x): x is string => typeof x === 'string'))]
    const bad = [...new Set(raw.filter(x => typeof x !== 'string').map(x => String(x)))]
    if (ids.length + bad.length === 0) return textResult('請帶 spec_ids。')
    const root = await getRoot($, state)
    const skipped: { id: string; why: string }[] = []
    const already: string[] = []
    const targets: Spec[] = []
    for (const x of bad) skipped.push({ id: x, why: '格式不符' })
    for (const id of ids) {
      if (!SPEC_ID_RE.test(id)) {
        skipped.push({ id, why: '格式不符' })
        continue
      }
      const spec = await readSpec($, root, id)
      if (!spec) skipped.push({ id, why: '找不到' })
      else if (spec.status === 'confirmed') already.push(id)
      else targets.push(spec)
    }
    const supList = (spec: Spec) => (Array.isArray(spec.supersedes) ? spec.supersedes.filter((x): x is string => typeof x === 'string') : [])
    const lines = (head: string, items: string[]) => (items.length ? `${head}\n${items.map(x => `- ${x}`).join('\n')}\n` : '')
    const summary = (confirmed: string[], marked: string[], base: string | undefined) =>
      lines('已確認規格：', confirmed) +
      lines('原本就是 confirmed：', already) +
      lines('略過：', skipped.map(x => `${x.id}（${x.why}）`)) +
      lines('已標 superseded：', marked) +
      `base_commit：${base ?? '（無）'}\n實作從使用者下一個指令開始。`
    if (targets.length === 0) return textResult(summary([], [], undefined).trimEnd())

    const unchanged = targets.map(t => `- ${t.id}（${t.status}）`).join('\n')
    const q =
      `確認以下 ${targets.length} 份規格？\n` +
      targets
        .map(spec => {
          const flagged = spec.requirements.filter(r => (spec.checks.layer2?.[r.id]?.length ?? 0) > 0).length
          const sups = supList(spec)
          const sup = sups.length ? `，將取代 ${sups.join('、')}` : ''
          // 冷讀狀態只取對應本版（spec_round／spec_revision 等於目前 round／revision）的最後一筆
          const cur = (spec.checks.cold_read ?? []).filter(c => c.spec_round === spec.checks.round && c.spec_revision === spec.checks.revision).at(-1)
          const cold = cur ? `${cur.unresolved.length} 項冷讀未同意` : '尚無本版冷讀紀錄'
          return `- ${spec.id}：共 ${spec.requirements.length} 條，${flagged} 條有標記，${spec.open_questions.length} 個未解問題，${cold}${sup}`
        })
        .join('\n')
    let ans: string
    try {
      ans = await $.ui.ask(q, ['確認', '修改', '取消'])
    } catch {
      return textResult(`無法詢問使用者（非互動模式或已關閉），以下規格維持原狀態：\n${unchanged}`)
    }
    if (ans === '取消') return textResult(`使用者取消，以下規格維持原狀態：\n${unchanged}`)
    if (ans !== '確認') {
      const extra = ans === '修改' ? '' : `：${ans}`
      // 要求修改一律清除固定的審查者（重新拆題後從第 1 輪重選）；只動本次詢問的規格，逐份重讀、單檔失敗不影響其他
      const failed: string[] = []
      await withSpecWrite(async () => {
        for (const t of targets) {
          try {
            bumpPinEpoch(t.id)
            const f = await readSpec($, root, t.id)
            if (f?.checks.reviewer !== undefined) await writeSpec($, root, t.id, resetPin(f))
          } catch {
            failed.push(t.id)
          }
        }
      })
      const failNote = failed.length ? `\n清除固定的審查者失敗：${failed.join('、')}` : ''
      return textResult(
        `使用者要求修改${extra}。以下規格維持原狀態：\n${unchanged}${failNote}\n請依意見調整相關簡報，帶 spec_id 重派 planner 後，再以 spec_ids 帶本次全部規格呼叫一次。`,
      )
    }

    // 詢問之後的讀改寫整段在寫入序列內：git／clock 先於最終重讀，寫回用 fresh，避免蓋掉詢問期間寫入的 cold_read
    return withSpecWrite(async () => {
      let base: string | undefined
      try {
        const r = await $.process.run(['git', 'rev-parse', 'HEAD'], { cwd: root })
        if (r.exitCode === 0 && r.stdout.trim()) base = r.stdout.trim()
      } catch {
        // 無 git 時不記 base_commit
      }
      const confirmedAt = new Date(await $.clock.now()).toISOString()
      // 詢問期間規格可能被改寫：逐份重讀，輪數／revision／agent 有變就整批不確認
      const changed: string[] = []
      const fresh: Spec[] = []
      for (const t of targets) {
        const f = await readSpec($, root, t.id)
        if (!f || f.checks.round !== t.checks.round || f.checks.revision !== t.checks.revision || f.checks.agent !== t.checks.agent) changed.push(t.id)
        else fresh.push(f)
      }
      if (changed.length) return textResult(`規格 ${changed.join('、')} 已更新，請重新確認。`)
      if (next.signal.aborted) return textResult('呼叫已中斷，規格狀態未變。')
      const done: Spec[] = []
      const paths: string[] = []
      for (const t of fresh) {
        try {
          await writeSpec($, root, t.id, { ...t, status: 'confirmed', confirmed_at: confirmedAt, ...(base ? { base_commit: base } : {}) })
          done.push(t)
          paths.push(`${t.id}：${specsDir(root)}/${t.id}.json`)
        } catch {
          skipped.push({ id: t.id, why: '寫入失敗' })
        }
      }
      // 只標本次確認成功的規格明確宣告取代的舊規格，排除本批 id；superseded 只是標記，沒有程式依它判斷
      const batch = new Set(ids)
      const olds = [...new Set(done.flatMap(supList))].filter(x => !batch.has(x))
      const marked: string[] = []
      for (const oldId of olds) {
        try {
          if (!SPEC_ID_RE.test(oldId)) continue
          const old = await readSpec($, root, oldId)
          if (!old || old.status === 'superseded') continue
          await writeSpec($, root, oldId, { ...old, status: 'superseded' })
          marked.push(oldId)
        } catch {
          // 略過
        }
      }
      return textResult(summary(paths, marked, base).trimEnd())
    })
  }).catch(($, e, next) => (next.called ? next(e) : { result: 'confirm_plan 內部錯誤，規格狀態未變。' }))

  on('tool.call', { tool: RECORD }, async ($, e: any, next) => {
    const v = validateColdRead({ spec_id: e.spec_id, round: e.round, comments: e.comments, unresolved: e.unresolved })
    if (!v.ok) return textResult(`格式錯誤，未寫入：\n${v.errors.map(x => `- ${x}`).join('\n')}\n請修正後重送。`)
    const { spec_id, ...input } = v.value
    if (!SPEC_ID_RE.test(spec_id)) return textResult('spec_id 格式不符，未寫入。')
    const root = await getRoot($, state)
    return withSpecWrite(async () => {
      const spec = await readSpec($, root, spec_id)
      if (!spec) return textResult(`找不到 spec_id ${spec_id}，未寫入。`)
      if (next.signal.aborted) return textResult('呼叫已中斷，未寫入。')
      const at = new Date(await $.clock.now()).toISOString()
      const updated = appendColdRead(spec, input, at)
      await writeSpec($, root, spec_id, updated)
      return textResult(`已記錄 ${spec_id} 第 ${input.round} 輪冷讀（共 ${updated.checks.cold_read!.length} 筆）。`)
    })
  }).catch(($, e, next) => (next.called ? next(e) : { result: 'record_cold_read 內部錯誤，未寫入。' }))

  on('tool.call', { tool: RUN }, async ($, e: any, next) => {
    const root = await getRoot($, state)
    return textResult(await runReviewer($, e, next.signal, root))
  }).catch(($, e, next) => (next.called ? next(e) : { result: '審查失敗：內部錯誤' }))

  on('command.run', { command: 'reviewer' }, async ($, e: any) => {
    const root = await getRoot($, state)
    return { text: await reviewerCommand($, String(e.args ?? ''), root) }
  }).catch(() => ({ text: '/reviewer 內部錯誤' }))

  // 寫入防護：規格檔只能經 submit_plan 修改
  for (const tool of GUARDED_TOOLS) {
    on('tool.call', { tool: tool as 'Write' }, async ($, e: any, next) => {
      const path: unknown = e.file_path ?? e.notebook_path
      if (typeof path !== 'string' || !path) return next(e)
      const root = await getRoot($, state)
      const real = await placed($, path)
      if (!real) return next(e)
      const DENY = { deny: '規格檔只能經 mcp__system1__submit_plan（帶 spec_id）修改；修改後需重新確認' }
      if (real === 'unsafe') return DENY // 不存在的路徑段含 `..`，落點無法判斷
      const top = (await $.fs.stat(root, { resolve: true }).catch(() => undefined))?.realPath ?? root
      // 比對不分大小寫（macOS 預設大小寫不敏感）
      const lower = real.toLowerCase()
      if (isGuardedSpecPath(lower, top.toLowerCase()) || isGuardedSpecPath(lower, root.toLowerCase())) return DENY
      return next(e)
    }).catch(($, e, next) => next(e))
  }

  // 同一回合只附加一次（grill-with-docs 會再載入 grilling，兩者都命中）。
  // 旗標存在閉包內；熱重載會重設為 false，最多多附加一次，可接受。
  let appendedThisTurn = false
  on('prompt.submit', ($, e, next) => {
    appendedThisTurn = false
    return next(e)
  }).catch(($, e, next) => next(e))

  on('skill.prompt', ($, e, next) => {
    if (isSpecSkill(e.skill) && !appendedThisTurn && !e.text.includes(SPEC_TAIL)) {
      appendedThisTurn = true
      return next({ ...e, text: e.text + (SPEC_TAIL.startsWith('\n') ? '' : '\n\n') + SPEC_TAIL })
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    if (e.subagent_type === 'fork') return next(e)
    // 本 plugin 自己的 agent：planner 回來後附上最新規格摘要
    if (typeof e.subagent_type === 'string' && e.subagent_type.startsWith('system1:')) {
      const before = state.written.seq
      const res = await next(e)
      if (e.subagent_type === 'system1:planner' && res.deny === undefined && state.written.seq !== before) {
        const note = `system1 規格摘要（spec_id ${state.written.id}）：\n${state.written.report}`
        return { ...res, context: [...(res.context ?? []), note] } as typeof res
      }
      return res
    }
    return next(e)
  }).catch(($, e, next) => next(e))
}
