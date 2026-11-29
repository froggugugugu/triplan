import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { CreateAssignmentEntrySchema } from '@/shared/types'
import type { AuthenticatedUser } from '../../auth/plugin.js'
import { reconcileOwnedMonthsOfMember } from '../../daily-records/reconcile-triggers.js'
import { ensureReconciledForRead } from '../../daily-records/scheduler.js'
import { db } from '../../db/client.js'
import { getClosedMonths } from '../../db/closed-months.js'
import {
  assignments,
  dailyRecordManagedMonths,
  members,
} from '../../db/schema.js'
import { CrudValidationError, registerCrudRoutes } from '../crud-factory.js'

type MonthlyValues = Record<string, number>

// projects ルートなど既存の利用箇所のために再エクスポートする
export { getClosedMonths }

/**
 * 締め済み月の値が変わる書込みを検出する。beforeUpdateはmonthlyValues/
 * actualMonthlyValuesが**パッチに含まれる場合のみ**現行値と差分比較する
 * （含まれないフィールドは変更されないため対象外）
 */
function findClosedMonthChange(
  closed: Set<string>,
  patch: {
    monthlyValues?: MonthlyValues
    actualMonthlyValues?: MonthlyValues
  },
  current: {
    monthlyValues: MonthlyValues
    actualMonthlyValues: MonthlyValues | null
  } | null,
): string | null {
  for (const m of closed) {
    if (patch.monthlyValues !== undefined) {
      const before = current?.monthlyValues?.[m] ?? 0
      const after = patch.monthlyValues[m] ?? 0
      if (before !== after) return m
    }
    if (patch.actualMonthlyValues !== undefined) {
      const before = current?.actualMonthlyValues?.[m]
      const after = patch.actualMonthlyValues[m]
      if (before !== after) return m
    }
  }
  return null
}

function closedMonthError(month: string): CrudValidationError {
  return new CrudValidationError(
    `${month}は締め済みのため変更できません（締めの解除にはgovernance:approve権限が必要です）`,
  )
}

/** 日次の作業記録が実績キーを所有している月（担当者ごと） */
async function getDailyManagedMonths(memberId: string): Promise<Set<string>> {
  const rows = await db
    .select({ month: dailyRecordManagedMonths.month })
    .from(dailyRecordManagedMonths)
    .where(eq(dailyRecordManagedMonths.memberId, memberId))
  return new Set(rows.map((r) => r.month))
}

/**
 * 日次管理の担当者×月の実績を、手で変えようとしていないかを調べる（D2・FR-009）。
 * 日次管理の月は日次の作業記録からの集計が正なので、`actualMonthlyValues` の該当キーが
 * 変わる書込みを拒否する。値が変わらないキーは通す（クライアントは実績のマップを丸ごと送る）。
 * 計画（`monthlyValues`）は制限しない
 */
function findDailyManagedChange(
  managed: ReadonlySet<string>,
  after: MonthlyValues | undefined,
  before: MonthlyValues | null | undefined,
): string | null {
  if (after === undefined) return null
  for (const month of [...managed].sort()) {
    if (before?.[month] !== after[month]) return month
  }
  return null
}

function dailyManagedError(month: string): CrudValidationError {
  return new CrudValidationError(
    `${month}の実績は日次の作業記録から集計されるため、直接は変更できません`,
  )
}

/**
 * 計画が変わったあと、その担当者の日次管理の月を按分し直す。
 * ファクトリのフックは業務の書込みとは別のトランザクションなので、失敗しても書込みは
 * 取り消さずログだけ残す（次の契機と夜間の全件収束で追いつく）
 */
async function reconcileAfterPlanChange(
  fastify: FastifyInstance,
  memberIds: Iterable<unknown>,
  user?: AuthenticatedUser,
): Promise<void> {
  for (const memberId of new Set(memberIds)) {
    if (typeof memberId !== 'string') continue
    try {
      await reconcileOwnedMonthsOfMember(memberId, user)
    } catch (error) {
      fastify.log.error(
        error,
        '[daily-records] 計画変更後の再集計に失敗しました（夜間の収束で追いつきます）',
      )
    }
  }
}

/** 浮動小数点の丸め誤差で誤検知しないための許容値 */
const CAPACITY_EPSILON = 0.001

/**
 * 担当者ごとの月次アサイン合計が、そのメンバーの稼働率上限（`members.capacityRatio`、
 * 既定1.0）を超えないことを検証する（data-model.md「重要なバリデーションルール」、
 * AssignmentTreeGrid.tsxのクライアント側チェックと同じ判定。サーバー側でも二重に担保する
 * ＝多人数運用での競合を防ぐ防御的検証）。
 */
async function validateMonthlyCap(
  memberId: string,
  monthlyValues: MonthlyValues,
  excludeAssignmentId?: string,
): Promise<void> {
  const others = (
    await db
      .select()
      .from(assignments)
      .where(eq(assignments.memberId, memberId))
  ).filter((a) => a.id !== excludeAssignmentId)

  const [member] = await db
    .select({ capacityRatio: members.capacityRatio })
    .from(members)
    .where(eq(members.id, memberId))
  const capacity = member?.capacityRatio ?? 1

  for (const [month, value] of Object.entries(monthlyValues)) {
    const otherTotal = others.reduce(
      (sum, a) => sum + ((a.monthlyValues as MonthlyValues)[month] ?? 0),
      0,
    )
    const total = otherTotal + value
    if (total > capacity + CAPACITY_EPSILON) {
      throw new CrudValidationError(
        `${month}の担当者アサイン合計が上限${capacity.toFixed(2)}を超えています（${total.toFixed(2)}）`,
      )
    }
  }
}

export default async function assignmentsRoutes(fastify: FastifyInstance) {
  registerCrudRoutes(fastify, {
    path: '/api/assignments',
    table: assignments,
    createSchema: CreateAssignmentEntrySchema,
    updateSchema: CreateAssignmentEntrySchema.partial(),
    // 日付が変わっていれば、予定から実績へ変わった分を反映してから返す
    beforeList: () => ensureReconciledForRead(fastify.log),
    beforeCreate: async (data) => {
      const memberId = data.memberId as string
      const monthlyValues = data.monthlyValues as MonthlyValues
      await validateMonthlyCap(memberId, monthlyValues)

      // 締め済み月に値（計画>0または実績の明示キー）を持つ新規レコードを拒否
      const closed = await getClosedMonths()
      const violation = findClosedMonthChange(
        closed,
        {
          monthlyValues,
          actualMonthlyValues: data.actualMonthlyValues as
            | MonthlyValues
            | undefined,
        },
        null,
      )
      if (violation) throw closedMonthError(violation)

      // 日次管理の月へ、実績つきの行を新しく作らせない
      const managedMonth = findDailyManagedChange(
        await getDailyManagedMonths(memberId),
        data.actualMonthlyValues as MonthlyValues | undefined,
        null,
      )
      if (managedMonth) throw dailyManagedError(managedMonth)
      return data
    },
    afterCreate: (row, user) =>
      reconcileAfterPlanChange(fastify, [row.memberId], user),
    afterUpdate: (row, context) =>
      reconcileAfterPlanChange(
        fastify,
        [row.memberId, context?.previous?.memberId],
        context?.user,
      ),
    afterDelete: (row, user) =>
      reconcileAfterPlanChange(fastify, [row.memberId], user),
    beforeUpdate: async (id, data) => {
      const [current] = await db
        .select()
        .from(assignments)
        .where(eq(assignments.id, id))

      // 締め済み月の値が変わるパッチを拒否（変更されない月キーは通す＝差分判定）
      if (
        data.monthlyValues !== undefined ||
        data.actualMonthlyValues !== undefined
      ) {
        const closed = await getClosedMonths()
        const violation = findClosedMonthChange(
          closed,
          {
            monthlyValues: data.monthlyValues as MonthlyValues | undefined,
            actualMonthlyValues: data.actualMonthlyValues as
              | MonthlyValues
              | undefined,
          },
          current
            ? {
                monthlyValues: current.monthlyValues as MonthlyValues,
                actualMonthlyValues:
                  current.actualMonthlyValues as MonthlyValues | null,
              }
            : null,
        )
        if (violation) throw closedMonthError(violation)
      }

      // 日次管理の月の実績が変わるパッチを拒否（値が同じキーは通す）。
      // 行を別の担当者へ付け替える場合は、移る先の日次管理の月へ実績を持ち込ませない
      if (current) {
        const currentActuals =
          current.actualMonthlyValues as MonthlyValues | null
        const nextActuals =
          (data.actualMonthlyValues as MonthlyValues | undefined) ??
          currentActuals ??
          {}
        const nextMemberId =
          (data.memberId as string | undefined) ?? current.memberId
        const managedMonth =
          findDailyManagedChange(
            await getDailyManagedMonths(current.memberId),
            data.actualMonthlyValues as MonthlyValues | undefined,
            currentActuals,
          ) ??
          (nextMemberId !== current.memberId
            ? (findDailyManagedChange(
                await getDailyManagedMonths(current.memberId),
                {},
                currentActuals,
              ) ??
              findDailyManagedChange(
                await getDailyManagedMonths(nextMemberId),
                nextActuals,
                null,
              ))
            : null)
        if (managedMonth) throw dailyManagedError(managedMonth)
      }

      // monthlyValuesを含まない部分更新（他フィールドのみの変更）は上限チェック対象外
      if (data.monthlyValues === undefined) return data
      const memberId =
        (data.memberId as string | undefined) ?? current?.memberId
      if (!memberId) return data
      await validateMonthlyCap(
        memberId,
        data.monthlyValues as MonthlyValues,
        id,
      )
      return data
    },
    beforeDelete: async (row) => {
      // 締め済み月に値を持つレコードの削除は「事実の消去」として拒否
      const closed = await getClosedMonths()
      const monthlyValues = row.monthlyValues as MonthlyValues
      const actualMonthlyValues = row.actualMonthlyValues as
        | MonthlyValues
        | null
        | undefined
      for (const m of closed) {
        if (
          (monthlyValues?.[m] ?? 0) > 0 ||
          actualMonthlyValues?.[m] !== undefined
        ) {
          throw new CrudValidationError(
            `締め済みの月（${m}）の実績を含むため削除できません`,
          )
        }
      }
    },
  })
}
