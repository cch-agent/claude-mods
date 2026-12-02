// 選定、詢問、固定（design.md 第 1、4 節）。收 `$` 的一律用 function 宣告。
import { addApproved } from './reviewer-config'
import { paths, updateLayer } from './reviewer-settings'
import { isBuiltin, type Choice, type PinnedReviewer, type RunInput, type Settings, type Verdict } from './reviewer-types'
import { pinEpoch, readSpec, withSpecWrite, writeSpec } from './spec-store'

export type Selected = { ok: true; choice: Choice } | { ok: false; reason: string; kind: 'input' | 'refused' }

/** 純函式：固定 ＞ 改選（不帶設定的 model）＞ 設定。pinned 只應由 cold_read 傳入 */
export function chooseReviewer(input: RunInput, pinned: PinnedReviewer | undefined, s: Settings): Selected {
  const no = (reason: string): Selected => ({ ok: false, reason, kind: 'input' })
  if (pinned !== undefined) {
    if (input.reviewer !== undefined || input.billing !== undefined) return no('此規格已固定審查者，不可改選')
    const choice: Choice = { reviewer: pinned.reviewer, billing: pinned.billing, source: 'pinned' }
    if (pinned.model !== undefined) choice.model = pinned.model
    if (pinned.effort !== undefined) choice.effort = pinned.effort
    return { ok: true, choice }
  }
  if (input.reviewer !== undefined && input.billing !== undefined) {
    const known = isBuiltin(input.reviewer) || Object.hasOwn(s.custom, input.reviewer)
    if (!known) return no(`不認得的審查者 ${input.reviewer}`)
    return { ok: true, choice: { reviewer: input.reviewer, billing: input.billing, source: 'reselect' } }
  }
  const choice: Choice = { reviewer: s.reviewer, billing: s.billing, source: 'settings' }
  if (s.model !== undefined) choice.model = s.model
  return { ok: true, choice }
}

const ASK = ['同意', '不同意']

async function askAgree($: any, question: string): Promise<boolean> {
  try {
    return (await $.ui.ask(question, ASK)) === '同意'
  } catch {
    return false
  }
}

/** 同意後把專案根目錄寫入全域檔 approved_api_projects；寫入失敗則不放行 */
async function approve($: any, root: string): Promise<Verdict> {
  const p = await paths($, root)
  const w = await updateLayer($, p.global, '全域檔', raw => addApproved(raw, root))
  return w.ok ? { ok: true } : { ok: false, reason: `無法記錄核准：${w.error}` }
}

/** 步驟 6：訂閱不問；固定＋api 且專案未核准 → 問一次，同意則寫入全域檔（2026-12-02 使用者決定）；改選＋api 一律問一次（不寫核准）；設定＋api 且專案層生效而未核准才問，同意則寫入全域檔 */
export async function consent($: any, root: string, c: Choice, s: Settings): Promise<Verdict> {
  if (c.billing === 'sub') return { ok: true }
  if (c.source === 'pinned') {
    if (s.approved.includes(root)) return { ok: true }
    const q = `此規格已固定使用 ${c.reviewer} 的 api 計費，可能產生費用，專案 ${root} 尚未核准。同意並記住（寫入全域檔的 approved_api_projects，之後此專案不再詢問）？`
    if (!(await askAgree($, q))) return { ok: false, reason: '使用者未同意此規格固定的 api 計費' }
    return approve($, root)
  }
  if (c.source === 'reselect') {
    const q = `本次審查要以 ${c.reviewer} 的 api 計費執行（可能產生費用）。同意？`
    return (await askAgree($, q)) ? { ok: true } : { ok: false, reason: '使用者未同意 api 計費' }
  }
  if (!s.projectEffective || s.approved.includes(root)) return { ok: true }
  const q = `專案設定檔指定了 api 計費（${c.reviewer}，可能產生費用），專案 ${root} 尚未核准。同意並記入全域檔的 approved_api_projects？`
  if (!(await askAgree($, q))) return { ok: false, reason: '使用者未同意此專案使用 api 計費' }
  return approve($, root)
}

/** 在 withSpecWrite 內重讀；規格不在、epoch 已變、已有不同的固定 → 不寫。只在 fresh 上加 checks.reviewer */
export async function persistPin($: any, root: string, specId: string, epoch: number, pin: PinnedReviewer): Promise<Verdict> {
  return withSpecWrite<Verdict>(async () => {
    try {
      const fresh = await readSpec($, root, specId)
      if (!fresh) return { ok: false, reason: '規格已不存在' }
      if (pinEpoch(specId) !== epoch) return { ok: false, reason: '規格在審查期間被修改或確認，固定已作廢' }
      const cur = fresh.checks.reviewer
      if (cur !== undefined) {
        const same = cur.reviewer === pin.reviewer && cur.billing === pin.billing && cur.model === pin.model && cur.effort === pin.effort
        return same ? { ok: true } : { ok: false, reason: '規格已固定了不同的審查者' }
      }
      const reviewer: PinnedReviewer = { reviewer: pin.reviewer, billing: pin.billing }
      if (pin.model !== undefined) reviewer.model = pin.model
      if (pin.effort !== undefined) reviewer.effort = pin.effort
      await writeSpec($, root, specId, { ...fresh, checks: { ...fresh.checks, reviewer } })
      return { ok: true }
    } catch (e) {
      return { ok: false, reason: `寫入失敗：${e instanceof Error ? e.message : String(e)}` }
    }
  })
}
