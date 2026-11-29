import { findRootProjectId, type PhaseLinkNode } from './task-phase-utils'

/**
 * 「マイワーク」のアサイン俯瞰。純関数。
 *
 * 担当者本人が「自分はどの案件に、どの月に、どれくらい入っているか」を一目で掴むための
 * 集計。タスク単位の配分を**ルート案件×月**へ畳む。計画（`monthlyValues`）だけを扱い、
 * 金額は一切扱わない（協力会社の担当者にも見せる画面のため）。
 */

export interface MyWorkProject extends PhaseLinkNode {
  code: string
  name: string
}

export interface MyWorkAssignment {
  taskId: string
  memberId: string
  monthlyValues: Record<string, number>
}

export interface MyWorkProjectRow {
  projectId: string
  projectCode: string
  projectName: string
  /** 月キー（"YYYY-MM"）→ 配分（人月）。0の月はキーを持たない */
  monthly: Record<string, number>
  /** 対象月レンジの合計（人月） */
  total: number
}

export interface MyWorkOverview {
  rows: MyWorkProjectRow[]
  /** 月キー → 全案件の配分合計（人月）。0の月も含む */
  monthTotals: Record<string, number>
  /** 対象月レンジ全体の合計（人月） */
  total: number
}

export interface BuildMyWorkOverviewInput {
  /** ログインユーザーに紐づく担当者id。未紐づけならnull */
  memberId: string | null
  projects: readonly MyWorkProject[]
  assignments: readonly MyWorkAssignment[]
  /** 集計対象の月キー（"YYYY-MM"）。通常は表示年度の12ヶ月 */
  monthKeys: readonly string[]
}

/** アサイン配分と同じ0.01刻みへ丸める（加算の浮動小数点誤差を表示・比較へ持ち込まない） */
function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/**
 * 自分の配分をルート案件×月で集計する。
 *
 * - 対象月レンジ内の配分が全て0の案件は行にしない
 * - ルート案件を辿れないアサイン（孤児タスク）は集計に含めない
 *   （どの案件か示せない数字を出すと「一目でわかる」を壊すため）
 * - 並びは合計の大きい順、同値は案件コード昇順（決定論）
 */
export function buildMyWorkOverview({
  memberId,
  projects,
  assignments,
  monthKeys,
}: BuildMyWorkOverviewInput): MyWorkOverview {
  const monthTotals: Record<string, number> = {}
  for (const month of monthKeys) monthTotals[month] = 0
  if (!memberId) return { rows: [], monthTotals, total: 0 }

  const months = new Set(monthKeys)
  const byId = new Map(projects.map((p) => [p.id, p]))
  const byProject = new Map<string, Record<string, number>>()

  for (const assignment of assignments) {
    if (assignment.memberId !== memberId) continue
    const rootId = findRootProjectId(assignment.taskId, projects)
    if (!rootId || !byId.has(rootId)) continue
    for (const [month, value] of Object.entries(assignment.monthlyValues)) {
      if (!months.has(month) || !(value > 0)) continue
      const monthly = byProject.get(rootId) ?? {}
      monthly[month] = (monthly[month] ?? 0) + value
      byProject.set(rootId, monthly)
    }
  }

  const rows: MyWorkProjectRow[] = []
  for (const [projectId, rawMonthly] of byProject) {
    const project = byId.get(projectId)
    if (!project) continue
    const monthly: Record<string, number> = {}
    let total = 0
    for (const month of monthKeys) {
      const value = round2(rawMonthly[month] ?? 0)
      if (value <= 0) continue
      monthly[month] = value
      total += value
      monthTotals[month] = round2((monthTotals[month] ?? 0) + value)
    }
    if (total <= 0) continue
    rows.push({
      projectId,
      projectCode: project.code,
      projectName: project.name,
      monthly,
      total: round2(total),
    })
  }

  rows.sort(
    (a, b) =>
      b.total - a.total || a.projectCode.localeCompare(b.projectCode, 'en'),
  )

  return {
    rows,
    monthTotals,
    total: round2(rows.reduce((sum, row) => sum + row.total, 0)),
  }
}
