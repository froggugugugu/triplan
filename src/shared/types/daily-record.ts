import { z } from 'zod'
import { DateOnlySchema } from './date-only'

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
    note: z.string().max(NOTE_MAX_LENGTH).optional(),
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
