import { create } from 'zustand'
import { getDataAdapter } from '@/infrastructure/adapters'
import { toast } from '@/shared/hooks/use-toast'
import type {
  DailyRecord,
  DailyRecordInput,
  DailyRecordPatch,
  DailyRecordWriteResult,
} from '@/shared/types/daily-record'
import {
  findOverlappingRecord,
  getRecordMonths,
  type RecordSpan,
} from '@/shared/utils/daily-record-utils'
import { useActualsStore } from './actuals-store'
import { useAssignmentStore } from './assignment-store'
import { notifyClosedMonth } from './closed-month-notice'
import { describeSaveFailure, isConflictError } from './persistence-error'
import { useProjectsStore } from './projects-store'

/**
 * 日次の作業記録（postgres モード専用）。表示中の担当者×期間の枠だけを持つ。
 *
 * - 書込みは楽観的に反映し、失敗したら枠だけを元へ戻す。月次実績（アサイン）は成功の応答でしか
 *   変えないので、戻す必要がない
 * - 成功の応答には再集計の結果が入っている。アサイン・案件・日次管理の索引の各ストアへ渡す
 * - 同じ担当者の枠は重ならない（D20）。締め済み月にかかる枠は変えられない。どちらもサーバーが
 *   最終的に守るが、通信の前にここでも止めて理由を伝える
 * - 同じ枠への連続した変更は順番に送る（前の応答の更新時刻を次の楽観ロックの期待値にする）
 */

export interface DailyRecordRange {
  memberId: string
  from: string
  to: string
}

interface DailyRecordState {
  records: DailyRecord[]
  /** 読み込み済みの担当者×期間（未読込は null） */
  range: DailyRecordRange | null
  /** 業務タイムゾーンの今日。この日付より前の計上日が実績（サーバーの値） */
  asOf: string | null
  timeZone: string | null
  loading: boolean

  /** 担当者×期間の枠を読む。local モードでは何もしない */
  loadRange: (range: DailyRecordRange) => Promise<void>
  /** 枠を作る。作れたら確定した枠、止めた・失敗したら null */
  createRecord: (input: DailyRecordInput) => Promise<DailyRecord | null>
  /** 枠を変える。変えられたら確定した枠、止めた・失敗したら null */
  updateRecord: (
    id: string,
    patch: DailyRecordPatch,
  ) => Promise<DailyRecord | null>
  /** 枠を消す。消せたら true */
  deleteRecord: (id: string) => Promise<boolean>
}

/** 枠ごとの送信待ち行列（同じ枠への変更を順番に送る） */
const queues = new Map<string, Promise<unknown>>()
/** サーバーが確定した最後の状態（失敗時に戻す先） */
const confirmed = new Map<string, DailyRecord>()
/** 読込の世代（古い応答が新しい表示を上書きしないようにする） */
let loadGeneration = 0

/** テスト用: モジュール内の状態を消す */
export function resetDailyRecordStoreInternals(): void {
  queues.clear()
  confirmed.clear()
  loadGeneration = 0
}

function notifyFailure(action: string, error: unknown) {
  toast({
    title: isConflictError(error)
      ? '他のユーザーが先に更新しました'
      : `作業記録の${action}に失敗しました`,
    description: describeSaveFailure(
      error,
      error instanceof Error ? error.message : undefined,
    ),
    variant: 'destructive',
  })
}

/** 締め済み月にかかっていれば知らせて true */
function rejectIfClosed(spans: readonly RecordSpan[]): boolean {
  const months = new Set<string>()
  for (const span of spans) {
    for (const month of getRecordMonths(span)) months.add(month)
  }
  const { isMonthClosed } = useActualsStore.getState()
  for (const month of [...months].sort()) {
    if (isMonthClosed(month)) {
      notifyClosedMonth(month)
      return true
    }
  }
  return false
}

/** 他の枠と重なっていれば知らせて true */
function rejectIfOverlapping(
  candidate: RecordSpan & { id?: string; memberId: string },
  records: readonly DailyRecord[],
): boolean {
  if (!findOverlappingRecord(candidate, records)) return false
  toast({
    title: '他の作業記録と時間が重なっています',
    description: '同じ時間に2つの作業は記録できません。時間をずらしてください',
    variant: 'destructive',
  })
  return true
}

/** 再集計の結果を各ストアへ渡す */
function applyWriteResult(result: DailyRecordWriteResult): void {
  useProjectsStore.getState().mergeServerProjects(result.projects)
  useAssignmentStore
    .getState()
    .mergeServerAssignments(result.assignments, result.removedAssignmentIds)
  useActualsStore.getState().applyDailyManagedChanges(result.managedMonths)
}

/** 同じ枠への操作を、前の操作の完了（成否を問わない）を待ってから実行する */
function enqueue<T>(id: string, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(id) ?? Promise.resolve()
  const next = previous.then(task, task)
  const settled = next.catch(() => undefined)
  queues.set(id, settled)
  settled.then(() => {
    if (queues.get(id) === settled) queues.delete(id)
  })
  return next
}

export const useDailyRecordStore = create<DailyRecordState>()((set, get) => {
  const replaceRecord = (record: DailyRecord) =>
    set((state) => ({
      records: state.records.map((r) => (r.id === record.id ? record : r)),
    }))

  return {
    records: [],
    range: null,
    asOf: null,
    timeZone: null,
    loading: false,

    loadRange: async (range) => {
      const api = getDataAdapter().dailyRecords
      if (!api) return
      const generation = ++loadGeneration
      set({ loading: true })
      try {
        const result = await api.list(range)
        if (generation !== loadGeneration) return
        confirmed.clear()
        for (const record of result.records) confirmed.set(record.id, record)
        set({
          records: result.records,
          range,
          asOf: result.asOf,
          timeZone: result.timeZone,
          loading: false,
        })
      } catch (error) {
        if (generation !== loadGeneration) return
        set({ loading: false })
        notifyFailure('読み込み', error)
      }
    },

    createRecord: async (input) => {
      const api = getDataAdapter().dailyRecords
      if (!api) return null
      if (rejectIfClosed([input])) return null
      if (rejectIfOverlapping(input, get().records)) return null

      const id = crypto.randomUUID()
      const now = new Date().toISOString()
      const draft: DailyRecord = {
        id,
        memberId: input.memberId,
        projectId: input.projectId,
        workDate: input.workDate,
        startMinute: input.startMinute,
        endMinute: input.endMinute,
        ...(input.note ? { note: input.note } : {}),
        canReadNote: true,
        enteredByName: null,
        enteredAsProxy: false,
        createdAt: now,
        updatedAt: now,
      }
      set((state) => ({ records: [...state.records, draft] }))

      return enqueue(id, async () => {
        try {
          const result = await api.create(input, { id })
          if (result.record) {
            confirmed.set(id, result.record)
            replaceRecord(result.record)
          }
          applyWriteResult(result)
          return result.record
        } catch (error) {
          set((state) => ({
            records: state.records.filter((r) => r.id !== id),
          }))
          notifyFailure('作成', error)
          return null
        }
      })
    },

    updateRecord: async (id, patch) => {
      const api = getDataAdapter().dailyRecords
      if (!api) return null
      const current = get().records.find((r) => r.id === id)
      if (!current) return null
      const next: DailyRecord = {
        ...current,
        ...(patch.projectId !== undefined
          ? { projectId: patch.projectId }
          : {}),
        ...(patch.workDate !== undefined ? { workDate: patch.workDate } : {}),
        ...(patch.startMinute !== undefined
          ? { startMinute: patch.startMinute }
          : {}),
        ...(patch.endMinute !== undefined
          ? { endMinute: patch.endMinute }
          : {}),
      }
      if (patch.note !== undefined) {
        if (patch.note === '') delete next.note
        else next.note = patch.note
      }
      if (rejectIfClosed([current, next])) return null
      if (rejectIfOverlapping(next, get().records)) return null

      // 楽観的に反映する（更新時刻は確定値のまま。次の期待値をずらさない）
      replaceRecord(next)

      return enqueue(id, async () => {
        // 期待値は「送る時点で確定している」更新時刻。直前の変更の応答が反映済み
        const expectedUpdatedAt = confirmed.get(id)?.updatedAt
        try {
          const result = await api.update(id, patch, { expectedUpdatedAt })
          if (result.record) {
            confirmed.set(id, result.record)
            // 後続の変更が待っていなければ確定値で置き換える。待っていれば、後続の
            // 楽観的な表示を保ったまま、確定した更新時刻とメモの可否だけを取り込む
            const display = get().records.find((r) => r.id === id)
            const hasLaterChange = display !== undefined && display !== next
            replaceRecord(
              hasLaterChange
                ? {
                    ...display,
                    updatedAt: result.record.updatedAt,
                    enteredByName: result.record.enteredByName,
                    enteredAsProxy: result.record.enteredAsProxy,
                  }
                : result.record,
            )
          }
          applyWriteResult(result)
          return result.record
        } catch (error) {
          // 枠だけを、サーバーが確定した最後の状態へ戻す
          const last = confirmed.get(id)
          if (last) replaceRecord(last)
          notifyFailure('変更', error)
          return null
        }
      })
    },

    deleteRecord: async (id) => {
      const api = getDataAdapter().dailyRecords
      if (!api) return false
      const current = get().records.find((r) => r.id === id)
      if (!current) return false
      if (rejectIfClosed([current])) return false

      set((state) => ({ records: state.records.filter((r) => r.id !== id) }))

      return enqueue(id, async () => {
        try {
          const result = await api.remove(id)
          confirmed.delete(id)
          applyWriteResult(result)
          return true
        } catch (error) {
          const last = confirmed.get(id) ?? current
          set((state) =>
            state.records.some((r) => r.id === id)
              ? state
              : { records: [...state.records, last] },
          )
          notifyFailure('削除', error)
          return false
        }
      })
    },
  }
})
