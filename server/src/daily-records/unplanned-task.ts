import { and, eq } from 'drizzle-orm'
import { generateProjectCode } from '@/shared/utils/project-code-generator'
import type { Tx } from '../db/client.js'
import { assignments, projects } from '../db/schema.js'

/**
 * 計画外作業の受け皿（D13。設計 ARCH §5.6・§15 #2）。
 *
 * 計画の無い案件に実績の時間があるとき、その実績を置くアサイン行を確保する。
 * - 子タスクを持つ案件: 案件直下に「計画外作業」タスク（`systemKind: 'unplanned_work'`）を
 *   1つだけ作り、そこへ担当者の行を作る
 * - 子タスクを持たない案件: タスクを作らず、案件そのもの（`taskId = 案件id`）に行を作る
 *   （子を足すと、案件に直接付いていたアサインと工数が葉の集計から消えるため）
 *
 * 行は計画値を持たない（`monthlyValues: {}`。月次実績の「計画外実績の追加」と同じ形）。
 */

export const UNPLANNED_TASK_NAME = '計画外作業'

type ProjectRow = typeof projects.$inferSelect
type AssignmentRow = typeof assignments.$inferSelect

export interface EnsuredUnplannedRow {
  assignment: AssignmentRow
  /** このとき新しく作った行か */
  createdAssignment: boolean
  /** このとき新しく作った計画外作業タスク（既にあった・作らなかった場合はnull） */
  createdTask: ProjectRow | null
}

/**
 * 案件×担当者の計画外アサイン行を返す。無ければ作る。何度呼んでも1つ。
 *
 * 呼び出し側は担当者単位のadvisory lock（`lockMember`）を取っていること
 * （同じ担当者の行を二重に作らないため）。タスクは案件ごとの部分unique indexと
 * `ON CONFLICT DO NOTHING`→読み直しで、担当者の違う同時実行でも1つに収まる。
 * 案件が無い・案件でない（level≠0）ときはnull
 */
export async function ensureUnplannedRow(
  tx: Tx,
  projectId: string,
  memberId: string,
): Promise<EnsuredUnplannedRow | null> {
  const [project] = await tx
    .select()
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1)
  if (!project || project.level !== 0) return null

  const children = await tx
    .select()
    .from(projects)
    .where(eq(projects.parentId, projectId))

  let taskId = projectId
  let createdTask: ProjectRow | null = null
  if (children.length > 0) {
    let task = children.find((c) => c.systemKind === 'unplanned_work')
    if (!task) {
      const inserted = await tx
        .insert(projects)
        .values({
          code: generateProjectCode(1, children, projectId, project.code),
          name: UNPLANNED_TASK_NAME,
          parentId: projectId,
          level: 1,
          systemKind: 'unplanned_work',
        })
        .onConflictDoNothing()
        .returning()
      createdTask = inserted[0] ?? null
      task = createdTask ?? undefined
      if (!task) {
        // 他のトランザクションが先に作った。確定後の行を読み直す
        const [existing] = await tx
          .select()
          .from(projects)
          .where(
            and(
              eq(projects.parentId, projectId),
              eq(projects.systemKind, 'unplanned_work'),
            ),
          )
          .limit(1)
        task = existing
      }
    }
    if (!task) return null
    taskId = task.id
  }

  const [existingRow] = await tx
    .select()
    .from(assignments)
    .where(
      and(
        eq(assignments.projectId, projectId),
        eq(assignments.taskId, taskId),
        eq(assignments.memberId, memberId),
      ),
    )
    .orderBy(assignments.id)
    .limit(1)
  if (existingRow) {
    return { assignment: existingRow, createdAssignment: false, createdTask }
  }

  const [created] = await tx
    .insert(assignments)
    .values({
      projectId,
      taskId,
      memberId,
      monthlyValues: {},
      actualMonthlyValues: {},
    })
    .returning()
  if (!created) return null
  return { assignment: created, createdAssignment: true, createdTask }
}
