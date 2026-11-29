import type { DailyRecord } from '@/shared/types/daily-record'
import type { DailyRecordRow } from '../db/schema.js'

/**
 * 日次の作業記録のメモの列秘匿（D5・D17・FR-015）。
 *
 * メモは本人の日記なので、読めるのは本人と、そのメモを自分で書いた代理入力者だけ。
 * 管理者でも読めない。一覧・作成・更新のすべての応答と監査証跡がここを通る。
 */

/** メモを読もうとしている利用者。`memberId` は `users.member_id`（未紐づけはnull） */
export interface NoteViewer {
  userId: string
  memberId: string | null
}

type NoteOwnership = Pick<DailyRecordRow, 'memberId' | 'noteAuthorUserId'>

/** 監査証跡・ログでメモの値の代わりに残す文字列 */
export const REDACTED_NOTE = '[非表示]'

function isOwner(row: NoteOwnership, viewer: NoteViewer): boolean {
  return viewer.memberId !== null && viewer.memberId === row.memberId
}

/** メモを読めるか（本人、または、そのメモを最後に書いた利用者） */
export function canReadNote(row: NoteOwnership, viewer: NoteViewer): boolean {
  if (isOwner(row, viewer)) return true
  return row.noteAuthorUserId !== null && row.noteAuthorUserId === viewer.userId
}

/**
 * メモを書き換えてよいか。本人は常に書ける。本人以外（代理入力者）は、メモが空か、
 * 自分が書いたメモのときだけ（見えない文章を上書きして消す事故を防ぐ）。
 * 枠そのものを書けるか（本人 or 代理入力の権限）は呼び出し側が先に判定する
 */
export function canWriteNote(
  row: NoteOwnership & Pick<DailyRecordRow, 'note'>,
  viewer: NoteViewer,
): boolean {
  if (isOwner(row, viewer)) return true
  if (row.note === null || row.note === '') return true
  return row.noteAuthorUserId !== null && row.noteAuthorUserId === viewer.userId
}

/**
 * 行を、その利用者が読める形へ直す。読めないときは `note` キー自体を落とす
 * （空のメモと伏せたメモを応答で区別させない＝メモの有無を漏らさない）。
 * `noteAuthorUserId`・`enteredByUserId` はサーバー内部の列なので応答に出さない
 */
export function toViewerRecord(
  row: DailyRecordRow,
  viewer: NoteViewer,
): DailyRecord {
  const readable = canReadNote(row, viewer)
  const record: DailyRecord = {
    id: row.id,
    memberId: row.memberId,
    projectId: row.projectId,
    workDate: row.workDate,
    startMinute: row.startMinute,
    endMinute: row.endMinute,
    canReadNote: readable,
    enteredByName: row.enteredByName,
    enteredAsProxy: row.enteredAsProxy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
  if (readable && row.note !== null && row.note !== '') record.note = row.note
  return record
}

/**
 * 監査証跡に残す行の写し（削除時）からメモを伏せる。メモが空でも同じ文字列にする
 * （管理者が監査証跡からメモの有無を読み取れないようにする）。誰が書いたかは残す
 */
export function redactRowForAudit(
  row: Record<string, unknown>,
): Record<string, unknown> {
  return { ...row, note: REDACTED_NOTE }
}

/** 監査証跡の差分（更新時）からメモの値を伏せる。変わったという事実だけを残す */
export function redactChangesForAudit<
  T extends Record<string, { before: unknown; after: unknown }>,
>(changes: T): T {
  if (!Object.hasOwn(changes, 'note')) return changes
  return {
    ...changes,
    note: { before: REDACTED_NOTE, after: REDACTED_NOTE },
  }
}
