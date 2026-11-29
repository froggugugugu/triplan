import { and, eq, sql } from 'drizzle-orm'
import { splitRecordByDay } from '@/shared/utils/daily-record-utils'
import type { AuthenticatedUser } from '../auth/plugin.js'
import { db, type Executor } from '../db/client.js'
import { dailyRecordManagedMonths, dailyRecords } from '../db/schema.js'
import { getAsOf } from './clock.js'
import {
  loadReconcileContext,
  MAX_RECORD_SPAN_DAYS,
  reconcileMemberMonth,
} from './reconcile.js'

/**
 * 再集計の契機（設計 ARCH §5.4.3）。作業記録の書込み以外で按分の前提が変わったときに、
 * 影響する担当者×月をまとめて再集計する。
 *
 * どの関数も冪等で、担当者×月ごとに別のトランザクションで実行する（1件の失敗が
 * 他を巻き込まない。途中で失敗しても、次の契機と夜間の全件収束で追いつく）。
 */

export interface MemberMonth {
  memberId: string
  month: string
}

function dedupe(pairs: readonly MemberMonth[]): MemberMonth[] {
  const seen = new Map<string, MemberMonth>()
  for (const pair of pairs) seen.set(`${pair.memberId}:${pair.month}`, pair)
  return [...seen.values()].sort((a, b) =>
    a.memberId === b.memberId
      ? a.month.localeCompare(b.month)
      : a.memberId.localeCompare(b.memberId),
  )
}

/** 日次が実績キーを所有している担当者×月（担当者・月で絞れる） */
export async function listOwnedPairs(
  executor: Executor,
  filter: { memberId?: string; month?: string } = {},
): Promise<MemberMonth[]> {
  const conditions = [
    filter.memberId
      ? eq(dailyRecordManagedMonths.memberId, filter.memberId)
      : undefined,
    filter.month ? eq(dailyRecordManagedMonths.month, filter.month) : undefined,
  ].filter((c) => c !== undefined)
  return executor
    .select({
      memberId: dailyRecordManagedMonths.memberId,
      month: dailyRecordManagedMonths.month,
    })
    .from(dailyRecordManagedMonths)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
}

/**
 * 計上日が [from, toExclusive) に入る案件枠を持つ担当者×月。
 * `from` が null なら `toExclusive` より前のすべて
 */
export async function listPairsWithRecordDates(
  executor: Executor,
  from: string | null,
  toExclusive: string,
): Promise<MemberMonth[]> {
  const rows = await executor
    .select({
      memberId: dailyRecords.memberId,
      workDate: dailyRecords.workDate,
      startMinute: dailyRecords.startMinute,
      endMinute: dailyRecords.endMinute,
    })
    .from(dailyRecords)
    .where(
      and(
        sql`${dailyRecords.projectId} IS NOT NULL`,
        sql`${dailyRecords.workDate} < ${toExclusive}::date`,
        from === null
          ? undefined
          : and(
              sql`${dailyRecords.workDate} >= ${from}::date - ${MAX_RECORD_SPAN_DAYS}::integer`,
              sql`${dailyRecords.workDate} + ((${dailyRecords.endMinute} - 1) / 1440) >= ${from}::date`,
            ),
      ),
    )
  const pairs: MemberMonth[] = []
  for (const row of rows) {
    for (const piece of splitRecordByDay(row)) {
      if (piece.date >= toExclusive) continue
      if (from !== null && piece.date < from) continue
      pairs.push({ memberId: row.memberId, month: piece.date.slice(0, 7) })
    }
  }
  return dedupe(pairs)
}

/** 一部の担当者×月の再集計に失敗したことを表す（成功した分は確定している） */
export class ReconcileIncompleteError extends Error {
  readonly failed: readonly MemberMonth[]
  readonly reconciled: number
  constructor(failed: readonly MemberMonth[], reconciled: number) {
    // 元のエラーの文面は載せない（Drizzle のクエリエラーは SQL の引数を含む）
    super(`${failed.length}件の担当者×月を再集計できませんでした`)
    this.name = 'ReconcileIncompleteError'
    this.failed = failed
    this.reconciled = reconciled
  }
}

/**
 * 担当者×月の一覧を、1件ずつ別のトランザクションで再集計する。再集計した件数を返す。
 * 1件が失敗しても残りは続け、最後に `ReconcileIncompleteError` で知らせる
 * （壊れた1行のために、他の全員の反映を止めない）
 */
export async function reconcilePairs(
  pairs: readonly MemberMonth[],
  options: { asOf?: string; actor?: AuthenticatedUser } = {},
): Promise<number> {
  const targets = dedupe(pairs)
  if (targets.length === 0) return 0
  const ctx = await loadReconcileContext(
    db,
    options.asOf ?? getAsOf(),
    options.actor,
  )
  let count = 0
  const failed: MemberMonth[] = []
  for (const pair of targets) {
    if (ctx.closedMonths.has(pair.month)) continue
    try {
      await db.transaction((tx) =>
        reconcileMemberMonth(tx, pair.memberId, pair.month, ctx),
      )
      count += 1
    } catch {
      failed.push(pair)
    }
  }
  if (failed.length > 0) throw new ReconcileIncompleteError(failed, count)
  return count
}

/** 担当者の、日次が所有している月をすべて再集計する（計画値が変わったとき） */
export async function reconcileOwnedMonthsOfMember(
  memberId: string,
  actor?: AuthenticatedUser,
): Promise<number> {
  return reconcilePairs(await listOwnedPairs(db, { memberId }), { actor })
}

/**
 * ある月を、関係する全担当者について再集計する（月次締めの直前・締め解除の直後）。
 * 対象は、その月を所有している担当者と、その月に実績の案件枠を持つ担当者
 */
export async function reconcileMonthForAllMembers(
  month: string,
  actor?: AuthenticatedUser,
): Promise<number> {
  const [year, mon] = month.split('-').map(Number)
  const nextMonthStart = new Date(Date.UTC(year ?? 1970, mon ?? 1, 1))
    .toISOString()
    .slice(0, 10)
  const asOf = getAsOf()
  // 実績になっているのは基準日より前の計上日だけ（文字列の日付どうしの比較）
  let toExclusive = nextMonthStart
  if (asOf < nextMonthStart) toExclusive = asOf
  const withRecords = (
    await listPairsWithRecordDates(db, `${month}-01`, toExclusive)
  ).filter((pair) => pair.month === month)
  const owned = await listOwnedPairs(db, { month })
  return reconcilePairs([...owned, ...withRecords], { asOf, actor })
}

/** 日次が所有している担当者×月をすべて再集計する（換算の設定値が変わったとき・夜間の収束） */
export async function reconcileAllOwned(
  options: { asOf?: string; actor?: AuthenticatedUser } = {},
): Promise<number> {
  return reconcilePairs(await listOwnedPairs(db), options)
}
