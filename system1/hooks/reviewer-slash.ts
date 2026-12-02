// /reviewer 指令。
import { applyChoice, customNames, parseArgs, resolveSettings, validCustom } from './reviewer-config'
import { paths, readLayers, updateLayer } from './reviewer-settings'
import { allStatuses, formatTable } from './reviewer-status'
import { BUILTINS, type Billing, type Settings } from './reviewer-types'

function describe(s: Settings): string {
  return `生效設定：reviewer=${s.reviewer}、billing=${s.billing}、model=${s.model ?? '（未指定）'}`
}

export async function reviewerCommand($: any, args: string, root: string): Promise<string> {
  const a = parseArgs(args)
  let p
  try {
    p = await paths($, root)
  } catch (e) {
    if ('error' in a) return `${a.error}\n可用的家：${[...BUILTINS].join('、')}；計費：sub、api`
    return `無法決定設定檔位置：${e instanceof Error ? e.message : String(e)}`
  }
  const layers = await readLayers($, p)
  if ('error' in a) {
    const names = [...BUILTINS, ...(layers.global.ok ? customNames(layers.global.raw) : [])]
    return `${a.error}\n可用的家：${names.join('、')}；計費：sub、api`
  }

  if (a.show) {
    const loaded =
      layers.global.ok && layers.project.ok ? resolveSettings(layers.global.raw, layers.project.raw, p) : undefined
    // 設定不合法時只顯示錯誤與可用狀態，不顯示「生效設定」
    const custom = layers.global.ok ? validCustom(p.global, layers.global.raw) : {}
    const table = formatTable(await allStatuses($, { custom }))
    const head = !layers.global.ok
      ? layers.global.error
      : !layers.project.ok
        ? layers.project.error
        : loaded && loaded.ok
          ? describe(loaded.settings)
          : loaded && !loaded.ok
            ? loaded.error
            : ''
    return `${head}\n各家可用狀態：\n${table}`
  }

  const names = [...BUILTINS, ...(layers.global.ok ? customNames(layers.global.raw) : [])]
  if (!layers.global.ok) return `${layers.global.error}\n未寫入任何檔案。`
  if (!names.includes(a.reviewer)) return `不認得的家「${a.reviewer}」。可用的家：${names.join('、')}`
  if (a.billing !== 'sub' && a.billing !== 'api') return `計費「${a.billing}」不合法。可用值：sub、api`
  const billing: Billing = a.billing
  const target = a.project ? p.project : p.global
  if (target === undefined) return '專案檔與全域檔是同一個檔（git root 為 HOME），--project 不適用，未寫入。'
  const r = await updateLayer($, target, a.project ? '專案檔' : '全域檔', raw => applyChoice(raw, a.reviewer, billing, a.model))
  if (!r.ok) return `${r.error}\n未寫入。`
  return `已寫入 ${target}：reviewer=${a.reviewer}、billing=${billing}、model=${a.model ?? '（未指定）'}`
}
