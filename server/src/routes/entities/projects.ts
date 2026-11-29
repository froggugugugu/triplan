import { and, eq, ne } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import {
  CreateEffortEntrySchema,
  CreateProjectSchema,
  CreateTaskSyncLogSchema,
} from '@/shared/types'
import { hasPermission } from '../../auth/rbac.js'
import { db } from '../../db/client.js'
import {
  assignments,
  efforts,
  projects,
  taskSyncLogs,
} from '../../db/schema.js'
import { CrudValidationError, registerCrudRoutes } from '../crud-factory.js'
import { getClosedMonths } from './assignments.js'

/**
 * コード一意性の検証（非公開の設計文書）。
 * コードは外部連携の突合キーのため、新たな重複を作る書込みを拒否する。
 * DBのunique制約は既存データに重複がありうるため張らず、アプリ層で担保する
 */
async function validateCodeUniqueness(
  code: string,
  excludeId?: string,
): Promise<void> {
  const rows = await db
    .select({ id: projects.id })
    .from(projects)
    .where(
      excludeId
        ? and(eq(projects.code, code), ne(projects.id, excludeId))
        : eq(projects.code, code),
    )
    .limit(1)
  if (rows.length > 0) {
    throw new CrudValidationError(
      `コード「${code}」は既に使われています（外部連携の突合キーのため重複できません）`,
    )
  }
}

/**
 * 応答用の行の正規化。description/background/purpose/completionCriteriaはクライアントZod
 * スキーマ側で`.optional()`のみ（`.nullable()`を伴わない）。DBの未設定値（NULL）をそのまま
 * 返すとJSON上null扱いになりZod検証に失敗するため、undefinedへ変換する。
 * 日次の作業記録のルートも、自動作成した計画外作業タスクを同じ形で返すために使う
 */
export function normalizeProjectRow(
  row: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...row,
    description: row.description ?? undefined,
    background: row.background ?? undefined,
    purpose: row.purpose ?? undefined,
    completionCriteria: row.completionCriteria ?? undefined,
    // .optional()のみのenumフィールド（未設定=frozen扱い）。NULLのままだと
    // クライアント側のDatabaseSchema検証に弾かれる（export-database.tsと同じ対応）
    evmUnitPriceMode: row.evmUnitPriceMode ?? undefined,
  }
}

export default async function projectsRoutes(fastify: FastifyInstance) {
  registerCrudRoutes(fastify, {
    path: '/api/projects',
    table: projects,
    createSchema: CreateProjectSchema,
    updateSchema: CreateProjectSchema.partial(),
    beforeCreate: async (input) => {
      // systemKind はサーバー（日次の作業記録の再集計）だけが付ける。クライアントの申告は捨てる
      const { systemKind: _ignored, ...data } = input
      await validateCodeUniqueness(data.code as string)
      // 計画外作業タスク（日次の作業記録の受け皿）は葉のまま保つ。子を足すと、
      // そこへ置いた計画外の実績がアサイン表・WBSの葉の集計から外れる
      if (typeof data.parentId === 'string') {
        const [parent] = await db
          .select({ systemKind: projects.systemKind })
          .from(projects)
          .where(eq(projects.id, data.parentId))
          .limit(1)
        if (parent?.systemKind === 'unplanned_work') {
          throw new CrudValidationError(
            '自動作成の計画外作業タスクには子タスクを追加できません',
          )
        }
      }
      return data
    },
    beforeUpdate: async (id, input) => {
      // systemKind は変えさせない（通常のタスクへ戻すと計画外作業タスクが二重に作られ、
      // 任意のタスクへ付けると進捗の集計から外れる）
      const { systemKind: _ignored, ...data } = input
      if (typeof data.parentId === 'string') {
        const [parent] = await db
          .select({ systemKind: projects.systemKind })
          .from(projects)
          .where(eq(projects.id, data.parentId))
          .limit(1)
        if (parent?.systemKind === 'unplanned_work') {
          throw new CrudValidationError(
            '自動作成の計画外作業タスクの下へは移動できません',
          )
        }
      }
      // コードが変わる更新のみ検証（既存重複データの無関係な編集をブロックしない）
      if (data.code !== undefined) {
        const [current] = await db
          .select({ code: projects.code })
          .from(projects)
          .where(eq(projects.id, id))
        if (current && current.code !== data.code) {
          await validateCodeUniqueness(data.code as string, id)
        }
      }
      return data
    },
    normalizeRow: normalizeProjectRow,
    // financials:readを持たないロール（partner）には受注金額をnullへマスクして返す
    // （nullはProjectSchema上有効な値＝「未設定」のためクライアントの検証を壊さない）
    redactRow: (row, role) =>
      hasPermission(role, 'financials:read')
        ? row
        : { ...row, contractAmount: null },
    // 締め済み月に値（計画>0または実績の明示キー）を持つアサインが対象ツリーに存在する
    // 場合、削除のカスケードが締め済みの事実を道連れに消すため400で拒否する
    // （P1-b段階2＝まで既知の制限として残置していたものを解消）
    beforeDelete: async (row) => {
      // 計画外作業タスクは、計画外の実績が置かれている間は消せない
      // （消すとカスケードでアサイン行ごと実績が消え、次の再集計でまた作られる）
      if (row.systemKind === 'unplanned_work') {
        const rows = await db
          .select({ actualMonthlyValues: assignments.actualMonthlyValues })
          .from(assignments)
          .where(eq(assignments.taskId, row.id as string))
        if (
          rows.some((r) => Object.keys(r.actualMonthlyValues ?? {}).length > 0)
        ) {
          throw new CrudValidationError(
            '計画外の実績が記録されているため削除できません。担当者に計画値を入れると実績が計画のあるタスクへ移り、削除できるようになります',
          )
        }
      }
      const allProjects = await db
        .select({ id: projects.id, parentId: projects.parentId })
        .from(projects)
      const targetIds = new Set<string>([row.id as string])
      let changed = true
      while (changed) {
        changed = false
        for (const p of allProjects) {
          if (p.parentId && targetIds.has(p.parentId) && !targetIds.has(p.id)) {
            targetIds.add(p.id)
            changed = true
          }
        }
      }
      const closedMonths = await getClosedMonths()
      if (closedMonths.size === 0) return
      const assignmentRows = await db.select().from(assignments)
      for (const entry of assignmentRows) {
        if (!targetIds.has(entry.projectId) && !targetIds.has(entry.taskId)) {
          continue
        }
        for (const month of closedMonths) {
          const plan =
            (entry.monthlyValues as Record<string, number>)[month] ?? 0
          const hasActual =
            (entry.actualMonthlyValues as Record<string, number> | null)?.[
              month
            ] !== undefined
          if (plan > 0 || hasActual) {
            throw new CrudValidationError(
              `締め済み月（${month}）の実績を含むアサインがあるため削除できません。先に月次実績画面で該当月の締めを解除してください`,
            )
          }
        }
      }
    },
  })

  registerCrudRoutes(fastify, {
    path: '/api/efforts',
    table: efforts,
    createSchema: CreateEffortEntrySchema,
    updateSchema: CreateEffortEntrySchema.partial(),
  })

  // 外部完了同期ログ（追記専用。ActualsImportLogと同じパターン）
  registerCrudRoutes(fastify, {
    path: '/api/taskSyncLogs',
    table: taskSyncLogs,
    createSchema: CreateTaskSyncLogSchema,
    updateSchema: CreateTaskSyncLogSchema.partial(),
    readOnly: true,
  })
}
