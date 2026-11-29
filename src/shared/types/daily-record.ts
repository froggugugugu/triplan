import { z } from 'zod'
import type { AssignmentEntry } from './assignment'
import { DateOnlySchema } from './date-only'
import type { Project } from './project'

/**
 * 日次の作業記録（/daily-records。postgres モード専用）。
 *
 * 本人が自分の1日を時間軸に書く「箱庭／日記」の1枠。案件（level===0）に紐づく枠だけが
 * 月で集計され、計画配分比で按分して AssignmentEntry.actualMonthlyValues へ書かれる
 * （再集計はサーバー。設計: output/design/ARCH_daily-time-records.md）。
 *
 * 時刻は業務タイムゾーンの壁時計で、`workDate`（開始日）の0時からの経過分で持つ。
 * 日をまたぐ枠は `endMinute` が1440以上になる（0時での分割は集計時に導出する）。
 */

/** 15分スナップ */
export const RECORD_SNAP_MINUTES = 15
export const MINUTES_PER_DAY = 1440
/** パレットからドロップした枠の既定の長さ（D16） */
export const DEFAULT_RECORD_MINUTES = 60
export const NOTE_MAX_LENGTH = 4000
/** 1枠の長さの技術上の上限（入力ミスと巨大な分割処理を防ぐ歯止め。ARCH §15 #1） */
export const MAX_RECORD_SPAN_MINUTES = MINUTES_PER_DAY * 31

const SnappedMinute = z.number().int().multipleOf(RECORD_SNAP_MINUTES)

/**
 * メモの本文。NUL 文字は受け付けない（PostgreSQL の text 型が保存できず、
 * 検証をすり抜けると保存時のエラーになる）
 */
export const DailyRecordNoteSchema = z
  .string()
  .max(NOTE_MAX_LENGTH)
  .refine((note) => !note.includes('\u0000'), {
    message: 'メモに使えない文字が含まれています',
  })

/** 書込みの入力（クライアント→サーバー）。id はクライアント生成（既存の楽観的更新） */
export const DailyRecordInputSchema = z
  .object({
    memberId: z.guid(),
    // null = 未分類（D10）。実績には数えない
    projectId: z.guid().nullable(),
    workDate: DateOnlySchema,
    startMinute: SnappedMinute.min(0).max(
      MINUTES_PER_DAY - RECORD_SNAP_MINUTES,
    ),
    endMinute: SnappedMinute,
    note: DailyRecordNoteSchema.optional(),
  })
  .refine((r) => r.endMinute > r.startMinute, {
    message: '終了は開始より後にしてください',
    path: ['endMinute'],
  })
  .refine((r) => r.endMinute - r.startMinute <= MAX_RECORD_SPAN_MINUTES, {
    message: '1枠の長さが上限を超えています',
    path: ['endMinute'],
  })
export type DailyRecordInput = z.infer<typeof DailyRecordInputSchema>

const DailyRecordBaseSchema = z.object({
  id: z.guid(),
  memberId: z.guid(),
  projectId: z.guid().nullable(),
  workDate: DateOnlySchema,
  startMinute: z.number().int(),
  endMinute: z.number().int(),
  // 最後に書いた人（サーバーが req.user からスタンプ）
  enteredByName: z.string().nullable(),
  // 最後の書込みが代理入力だったか（書込み時点の事実）
  enteredAsProxy: z.boolean(),
  createdAt: z.string().datetime(),
  // 楽観ロックの期待値
  updatedAt: z.string().datetime(),
})

/**
 * サーバー応答。`note` は読める人（本人・そのメモを書いた代理入力者）にだけ入る。
 * `canReadNote` は利用者ごとに違うため応答時に導出する（保存しない）
 */
export const DailyRecordSchema = DailyRecordBaseSchema.extend({
  note: z.string().optional(),
  canReadNote: z.boolean(),
})
export type DailyRecord = z.infer<typeof DailyRecordSchema>

/** JSON エクスポートの形。メモは含めない（バックアップは pg_dump を正とする。ARCH §15 #3） */
export const DailyRecordExportSchema = DailyRecordBaseSchema
export type DailyRecordExport = z.infer<typeof DailyRecordExportSchema>

/** 一覧の応答。`asOf` は業務タイムゾーンの今日（この日付より前の計上日が実績） */
export interface DailyRecordListResult {
  asOf: string
  timeZone: string
  records: DailyRecord[]
}

/** 部分更新の入力。担当者は変えられない。`note` は読めないメモなら送らない */
export type DailyRecordPatch = Partial<
  Pick<
    DailyRecordInput,
    'projectId' | 'workDate' | 'startMinute' | 'endMinute' | 'note'
  >
>

/** 日次の集計が月次実績を所有している担当者×月（その月の実績は手で変えられない） */
export interface DailyManagedMonth {
  memberId: string
  month: string
}

export interface DailyManagedMonthChange extends DailyManagedMonth {
  managed: boolean
}

/**
 * 書込みの応答。枠と一緒に、同じトランザクションで行われた月次実績への再集計の結果が返る。
 * クライアントはこれを各ストアへ反映する（アサインを読み直さなくてよい）
 */
export interface DailyRecordWriteResult {
  /** 作成・変更した枠（自分が読める形）。削除のときは null */
  record: DailyRecord | null
  /** 再集計で値が変わった・新しく作ったアサイン行（サーバー確定行） */
  assignments: AssignmentEntry[]
  removedAssignmentIds: string[]
  /** 新しく作った計画外作業タスク */
  projects: Project[]
  managedMonths: DailyManagedMonthChange[]
}

/** 実績になった未分類の枠の担当者別集計（締め前の警告用） */
export interface UnclassifiedSummaryRow {
  memberId: string
  count: number
  minutes: number
}
