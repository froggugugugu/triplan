import type {
  DailyManagedMonth,
  DailyRecordInput,
  DailyRecordListResult,
  DailyRecordPatch,
  DailyRecordWriteResult,
  UnclassifiedSummaryRow,
} from '@/shared/types/daily-record'
import type { createAuthenticatedFetcher } from './authenticated-fetch'

/**
 * 日次の作業記録の通信口（postgres モード専用）。
 *
 * レコード単位CRUD（`DataAdapter.list/create/update/remove`）に載せない理由:
 * - 一覧は「担当者×期間」で取る（全件を state に持たない）
 * - 書込みの応答が、枠だけでなく月次実績への再集計の結果（アサイン行・計画外作業タスク・
 *   日次管理の月の変化）を一緒に返す
 * - メモは利用者ごとに見え方が違う（サーバーが列を落として返す）
 *
 * local モードには存在しない（`DataAdapter.dailyRecords` が undefined）。
 */
export interface DailyRecordsApi {
  /** 担当者の、期間 [from, to]（両端を含む日付。最大62日）にかかる枠 */
  list(params: {
    memberId: string
    from: string
    to: string
  }): Promise<DailyRecordListResult>
  /** `options.id` を渡すと、そのidで確定する（楽観的更新の仮idをそのまま使う） */
  create(
    input: DailyRecordInput,
    options?: { id?: string },
  ): Promise<DailyRecordWriteResult>
  /** `options.expectedUpdatedAt` を渡すと楽観ロックが効く（食い違えば412） */
  update(
    id: string,
    patch: DailyRecordPatch,
    options?: { expectedUpdatedAt?: string },
  ): Promise<DailyRecordWriteResult>
  remove(id: string): Promise<DailyRecordWriteResult>
  /** 日次が実績を所有している担当者×月（月の範囲は "YYYY-MM"） */
  listManagedMonths(params: {
    from: string
    to: string
  }): Promise<DailyManagedMonth[]>
  /** 実績になった未分類の枠の、担当者別の件数と分（締め前の警告用） */
  getUnclassifiedSummary(month: string): Promise<UnclassifiedSummaryRow[]>
}

const BASE = '/api/dailyRecords'

export function createDailyRecordsApi(
  fetcher: ReturnType<typeof createAuthenticatedFetcher>,
): DailyRecordsApi {
  return {
    list: ({ memberId, from, to }) =>
      fetcher.request<DailyRecordListResult>(
        `${BASE}?${new URLSearchParams({ memberId, from, to })}`,
      ),
    create: (input, options) =>
      fetcher.request<DailyRecordWriteResult>(BASE, {
        method: 'POST',
        body: JSON.stringify(
          options?.id ? { ...input, id: options.id } : input,
        ),
      }),
    update: (id, patch, options) =>
      fetcher.request<DailyRecordWriteResult>(`${BASE}/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
        headers: options?.expectedUpdatedAt
          ? { 'X-Expected-Updated-At': options.expectedUpdatedAt }
          : undefined,
      }),
    remove: (id) =>
      fetcher.request<DailyRecordWriteResult>(`${BASE}/${id}`, {
        method: 'DELETE',
      }),
    listManagedMonths: ({ from, to }) =>
      fetcher.request<DailyManagedMonth[]>(
        `${BASE}/managed-months?${new URLSearchParams({ from, to })}`,
      ),
    getUnclassifiedSummary: (month) =>
      fetcher.request<UnclassifiedSummaryRow[]>(
        `${BASE}/unclassified-summary?${new URLSearchParams({ month })}`,
      ),
  }
}
