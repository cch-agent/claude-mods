// T5 填入 runReviewer；T1 放 RUN_SCHEMA、RUN_DESCRIPTION（完成品）與骨架。

export const RUN_DESCRIPTION =
  '請外部審查者（依設定為 Codex、Grok、Gemini 或自訂 CLI）審閱內容並回傳意見。需要外部審查者意見時呼叫 run_reviewer。' +
  'kind 為 cold_read 時用於規格冷讀（須帶 spec_id 與 item_count，結論行為「結論：同意」或「結論：仍有意見」）；' +
  '架構討論用 discussion；臨時 code review 用 code_review。content 為內嵌的完整內容，審查者不會讀 repo。' +
  '失敗時回傳原因與各審查者的可用狀態。'

export const RUN_SCHEMA = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['cold_read', 'discussion', 'code_review'], description: '審查類型' },
    purpose: { type: 'string', description: '一句話說明這次審查的目的' },
    content: { type: 'string', description: '內嵌的完整內容（審查者不讀 repo）' },
    spec_id: { type: 'string', description: 'kind 為 cold_read 時必填：被冷讀的規格 id' },
    item_count: { type: 'integer', description: 'kind 為 cold_read 時必填：規格條目數' },
    reviewer: { type: 'string', description: '只供冷讀第 1 輪改選：審查者名稱；須與 billing 一起帶' },
    billing: { type: 'string', enum: ['sub', 'api'], description: '只供冷讀第 1 輪改選：計費方式；須與 reviewer 一起帶' },
  },
  required: ['kind', 'purpose', 'content'],
}

export async function runReviewer($: any, _e: any, _signal: AbortSignal, _root: string): Promise<string> {
  void $
  throw new Error('T5: not implemented')
}
