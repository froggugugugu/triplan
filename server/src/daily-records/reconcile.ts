import { and, eq, inArray, or, sql } from 'drizzle-orm'
import type { AssignmentEntry } from '@/shared/types/assignment'
import {
  MAX_RECORD_SPAN_MINUTES,
  MINUTES_PER_DAY,
} from '@/shared/types/daily-record'
import { HOURS_PER_DAY, WORKDAYS_PER_MONTH } from '@/shared/utils/budget-utils'
import {
  computeMonthlyActualsFromRecords,
  isDailyManagedMonth,
  type ManMonthSettings,
  sumActualMinutesByProject,
  type TaskNode,
} from '@/shared/utils/daily-record-utils'
import { type AuditEntry, recordAudit } from '../audit/record.js'
import type { AuthenticatedUser } from '../auth/plugin.js'
import type { Executor, Tx } from '../db/client.js'
import { getClosedMonths } from '../db/closed-months.js'
import {
  appSettings,
  assignments,
  dailyRecordManagedMonths,
  dailyRecords,
  projects,
} from '../db/schema.js'
import { ensureUnplannedRow } from './unplanned-task.js'

/**
 * 日次の作業記録から月次実績（`assignments.actualMonthlyValues`）への反映
 * （設計 ARCH §5.4.2）。担当者×月を単位に、何度呼んでも同じ結果になる（冪等）。
 *
 * - 日次管理の月（案件枠の実績が1件以上。D18）は、日次がその月の実績キーをすべて所有する
 * - 所有の記録（`daily_record_managed_months`）があるので、案件枠が0件へ戻ったときに
 *   「日次が書いたキーだけ」を消せる。手入力しかない月（所有なし）には触らない
 * - 締め済み月は何もしない（FR-011）
 */

/** 1枠の長さの上限（日数）。期間で枠を探すときの、開始日の下限に使う */
export const MAX_RECORD_SPAN_DAYS = MAX_RECORD_SPAN_MINUTES / MINUTES_PER_DAY

type ProjectRow = typeof projects.$inferSelect
type AssignmentRow = typeof assignments.$inferSelect

export interface ReconcileContext {
  /** 基準日（業務タイムゾーンの今日）。計上日がこれより前の枠が実績 */
  asOf: string
  settings: ManMonthSettings
  closedMonths: ReadonlySet<string>
  /** 監査証跡に残す操作者。スケジューラなど利用者のいない契機ではundefined */
  actor?: AuthenticatedUser
}

export interface ManagedMonthChange {
  memberId: string
  month: string
  managed: boolean
}

export interface ReconcileDiff {
  /** 値が変わった・新しく作ったアサイン行（確定後の状態） */
  assignments: AssignmentRow[]
  removedAssignmentIds: string[]
  /** 新しく作った計画外作業タスク */
  projects: ProjectRow[]
  /** 所有が変わった担当者×月 */
  managedMonths: ManagedMonthChange[]
}

export function emptyDiff(): ReconcileDiff {
  return {
    assignments: [],
    removedAssignmentIds: [],
    projects: [],
    managedMonths: [],
  }
}

/** 複数の再集計の差分を1つにまとめる（同じ行は後の状態を残し、消した行は落とす） */
export function mergeDiffs(diffs: readonly ReconcileDiff[]): ReconcileDiff {
  const rows = new Map<string, AssignmentRow>()
  const removed = new Set<string>()
  const tasks = new Map<string, ProjectRow>()
  const managed = new Map<string, ManagedMonthChange>()
  for (const diff of diffs) {
    for (const row of diff.assignments) {
      rows.set(row.id, row)
      removed.delete(row.id)
    }
    for (const id of diff.removedAssignmentIds) {
      rows.delete(id)
      removed.add(id)
    }
    for (const task of diff.projects) tasks.set(task.id, task)
    for (const change of diff.managedMonths) {
      managed.set(`${change.memberId}:${change.month}`, change)
    }
  }
  return {
    assignments: [...rows.values()],
    removedAssignmentIds: [...removed],
    projects: [...tasks.values()],
    managedMonths: [...managed.values()],
  }
}

/**
 * 担当者単位のadvisory lock（トランザクション終了で自動解放）。
 *
 * 同じ担当者の作業記録の書込みと再集計を直列にする。担当者×月ではなく担当者で取るのは、
 * 月をまたぐ枠が複数の月を触るときのロック順（デッドロック）と、計画外アサイン行の
 * 二重作成を、まとめて構造的に無くすため。1人の書込みは同時に何本も来ないので、
 * 粒度を粗くしても待ちは起きにくい
 */
export async function lockMember(tx: Tx, memberId: string): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`daily-records:${memberId}`}, 0))`,
  )
}

/** 人月換算の設定値（全社設定。未設定なら8時間・20日） */
export async function loadManMonthSettings(
  executor: Executor,
): Promise<ManMonthSettings> {
  const [row] = await executor
    .select({
      hoursPerDay: appSettings.hoursPerDay,
      workdaysPerMonth: appSettings.workdaysPerMonth,
    })
    .from(appSettings)
    .limit(1)
  return {
    hoursPerDay: row?.hoursPerDay ?? HOURS_PER_DAY,
    workdaysPerMonth: row?.workdaysPerMonth ?? WORKDAYS_PER_MONTH,
  }
}

/** 再集計に要る共通の情報（設定値・締め済み月）を読む */
export async function loadReconcileContext(
  executor: Executor,
  asOf: string,
  actor?: AuthenticatedUser,
): Promise<ReconcileContext> {
  return {
    asOf,
    settings: await loadManMonthSettings(executor),
    closedMonths: await getClosedMonths(executor),
    actor,
  }
}

/** "YYYY-MM" の翌月1日（"YYYY-MM-DD"） */
function nextMonthStart(month: string): string {
  const [year, mon] = month.split('-').map(Number)
  const d = new Date(Date.UTC(year ?? 1970, mon ?? 1, 1))
  return d.toISOString().slice(0, 10)
}

function toEntry(row: AssignmentRow): AssignmentEntry {
  return {
    id: row.id,
    projectId: row.projectId,
    taskId: row.taskId,
    memberId: row.memberId,
    monthlyValues: row.monthlyValues ?? {},
    actualMonthlyValues: row.actualMonthlyValues ?? {},
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function isEmptyMap(map: Record<string, number> | null | undefined): boolean {
  return !map || Object.keys(map).length === 0
}

/**
 * 担当者×月を再集計し、変わったものを返す。監査証跡も同じトランザクションで残す。
 */
export async function reconcileMemberMonth(
  tx: Tx,
  memberId: string,
  month: string,
  ctx: ReconcileContext,
): Promise<ReconcileDiff> {
  const diff = emptyDiff()
  // 締め済み月は凍結。日次の枠が残っていても実績を書かない
  if (ctx.closedMonths.has(month)) return diff

  await lockMember(tx, memberId)
  // 呼び出し側が持つ締め済み月は、まとめて再集計を始めた時点のもの。長い追いつきの途中で
  // 締められた月へ書かないよう、ロックを取った後の最新の状態で確かめ直す
  if ((await getClosedMonths(tx)).has(month)) return diff

  const monthStart = `${month}-01`
  const monthEndExclusive = nextMonthStart(month)
  const records = await tx
    .select({
      memberId: dailyRecords.memberId,
      projectId: dailyRecords.projectId,
      workDate: dailyRecords.workDate,
      startMinute: dailyRecords.startMinute,
      endMinute: dailyRecords.endMinute,
    })
    .from(dailyRecords)
    .where(
      and(
        eq(dailyRecords.memberId, memberId),
        sql`${dailyRecords.workDate} < ${monthEndExclusive}::date`,
        // 1枠は最長31日なので、月初にかかる枠の開始日は月初の31日前より後。
        // 下限を付けて、担当者の過去の全履歴ではなく前後2か月ぶんだけを読む
        sql`${dailyRecords.workDate} >= ${monthStart}::date - ${MAX_RECORD_SPAN_DAYS}::integer`,
        sql`${dailyRecords.workDate} + ((${dailyRecords.endMinute} - 1) / 1440) >= ${monthStart}::date`,
      ),
    )
  const minutes = sumActualMinutesByProject(records, memberId, month, ctx.asOf)

  const [ownedRow] = await tx
    .select({ month: dailyRecordManagedMonths.month })
    .from(dailyRecordManagedMonths)
    .where(
      and(
        eq(dailyRecordManagedMonths.memberId, memberId),
        eq(dailyRecordManagedMonths.month, month),
      ),
    )
    .limit(1)
  const owned = ownedRow !== undefined

  const rows = await tx
    .select()
    .from(assignments)
    .where(eq(assignments.memberId, memberId))
    .orderBy(assignments.id)

  // 計画外行の判定に要るノード（行の案件・時間のある案件と、その直下の子）
  const projectIds = [
    ...new Set([...rows.map((r) => r.projectId), ...minutes.keys()]),
  ]
  const tasks: TaskNode[] =
    projectIds.length === 0
      ? []
      : (
          await tx
            .select({
              id: projects.id,
              parentId: projects.parentId,
              systemKind: projects.systemKind,
            })
            .from(projects)
            .where(
              or(
                inArray(projects.id, projectIds),
                inArray(projects.parentId, projectIds),
              ),
            )
        ).map((t) => ({
          id: t.id,
          parentId: t.parentId,
          systemKind:
            t.systemKind === 'unplanned_work' ? 'unplanned_work' : null,
        }))
  const parentIds = new Set(
    tasks.map((t) => t.parentId).filter((id): id is string => !!id),
  )
  const unplannedTaskIds = new Set(
    tasks.filter((t) => t.systemKind === 'unplanned_work').map((t) => t.id),
  )
  const isUnplannedRow = (row: AssignmentRow) =>
    unplannedTaskIds.has(row.taskId) ||
    (row.taskId === row.projectId && !parentIds.has(row.projectId))

  const audit: AuditEntry[] = []
  const now = new Date()

  /** 行の当該月のキーを消す。計画外行が空になったら行ごと消す */
  const removeKey = async (row: AssignmentRow) => {
    const before = row.actualMonthlyValues ?? {}
    if (!Object.hasOwn(before, month)) return
    const [updated] = await tx
      .update(assignments)
      .set({
        actualMonthlyValues: sql`${assignments.actualMonthlyValues} - ${month}::text`,
        updatedAt: now,
      })
      .where(eq(assignments.id, row.id))
      .returning()
    if (!updated) return
    if (
      isUnplannedRow(updated) &&
      isEmptyMap(updated.monthlyValues) &&
      isEmptyMap(updated.actualMonthlyValues)
    ) {
      // 後片付け: 計画も実績も無くなった計画外行は消す（タスクはPMが見つけられるよう残す）
      await tx.delete(assignments).where(eq(assignments.id, row.id))
      diff.removedAssignmentIds.push(row.id)
      audit.push({
        entity: 'assignments',
        entityId: row.id,
        action: 'delete',
        changes: row,
      })
      return
    }
    diff.assignments.push(updated)
    audit.push({
      entity: 'assignments',
      entityId: row.id,
      action: 'update',
      changes: {
        actualMonthlyValues: {
          before,
          after: updated.actualMonthlyValues,
        },
      },
    })
  }

  /** 行の当該月へ値を書く */
  const setValue = async (row: AssignmentRow, value: number) => {
    const before = row.actualMonthlyValues ?? {}
    const [updated] = await tx
      .update(assignments)
      .set({
        actualMonthlyValues: sql`${assignments.actualMonthlyValues} || jsonb_build_object(${month}::text, ${value}::numeric)`,
        updatedAt: now,
      })
      .where(eq(assignments.id, row.id))
      .returning()
    if (!updated) return
    diff.assignments.push(updated)
    audit.push({
      entity: 'assignments',
      entityId: row.id,
      action: 'update',
      changes: {
        actualMonthlyValues: { before, after: updated.actualMonthlyValues },
      },
    })
  }

  if (!isDailyManagedMonth(minutes)) {
    // 日次管理でなくなった。日次が所有していた月だけ、書いたキーを消して所有を手放す。
    // 所有していない月は手入力の値なので触らない
    if (owned) {
      for (const row of rows) await removeKey(row)
      await tx
        .delete(dailyRecordManagedMonths)
        .where(
          and(
            eq(dailyRecordManagedMonths.memberId, memberId),
            eq(dailyRecordManagedMonths.month, month),
          ),
        )
      diff.managedMonths.push({ memberId, month, managed: false })
    }
    await recordAudit(tx, ctx.actor, audit)
    return diff
  }

  if (!owned) {
    await tx
      .insert(dailyRecordManagedMonths)
      .values({ memberId, month })
      .onConflictDoNothing()
    diff.managedMonths.push({ memberId, month, managed: true })
  }

  const plan = computeMonthlyActualsFromRecords({
    memberId,
    month,
    asOf: ctx.asOf,
    settings: ctx.settings,
    records,
    assignments: rows.map(toEntry),
    tasks,
  })
  const rowById = new Map(rows.map((r) => [r.id, r]))

  for (const id of plan.remove) {
    const row = rowById.get(id)
    if (row) await removeKey(row)
  }
  for (const [id, value] of plan.set) {
    const row = rowById.get(id)
    if (row) await setValue(row, value)
  }
  for (const { projectId, value } of plan.unplanned) {
    const ensured = await ensureUnplannedRow(tx, projectId, memberId)
    // 案件が消えた・案件でない場合は置き場が無い（枠は未分類へ落ちているはず）
    if (!ensured) continue
    if (ensured.createdTask) {
      diff.projects.push(ensured.createdTask)
      audit.push({
        entity: 'projects',
        entityId: ensured.createdTask.id,
        action: 'create',
      })
    }
    if (ensured.createdAssignment) {
      audit.push({
        entity: 'assignments',
        entityId: ensured.assignment.id,
        action: 'create',
      })
    }
    await setValue(ensured.assignment, value)
  }

  await recordAudit(tx, ctx.actor, audit)
  return diff
}

/** 複数の担当者×月を昇順に再集計し、差分をまとめる */
export async function reconcileMemberMonths(
  tx: Tx,
  memberId: string,
  months: Iterable<string>,
  ctx: ReconcileContext,
): Promise<ReconcileDiff> {
  const diffs: ReconcileDiff[] = []
  for (const month of [...new Set(months)].sort()) {
    diffs.push(await reconcileMemberMonth(tx, memberId, month, ctx))
  }
  return mergeDiffs(diffs)
}
