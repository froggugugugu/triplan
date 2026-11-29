import { describe, expect, it } from 'vitest'
import { buildMyWorkOverview } from '../my-work-utils'

const ME = 'me'
const MONTHS = ['2026-04', '2026-05', '2026-06']

const projects = [
  { id: 'a', code: 'P001', name: '案件A', parentId: null },
  { id: 'a1', code: 'P001-01', name: '設計', parentId: 'a' },
  { id: 'a11', code: 'P001-01-01', name: '画面設計', parentId: 'a1' },
  { id: 'a12', code: 'P001-01-02', name: 'API設計', parentId: 'a1' },
  { id: 'b', code: 'P002', name: '案件B', parentId: null },
  { id: 'b1', code: 'P002-01', name: '実装', parentId: 'b' },
]

function assignment(
  taskId: string,
  monthlyValues: Record<string, number>,
  memberId = ME,
) {
  return { taskId, memberId, monthlyValues }
}

describe('buildMyWorkOverview', () => {
  it('タスク単位の配分をルート案件×月へ畳み、月合計と総合計を出す', () => {
    const result = buildMyWorkOverview({
      memberId: ME,
      projects,
      assignments: [
        assignment('a11', { '2026-04': 0.3, '2026-05': 0.2 }),
        assignment('a12', { '2026-04': 0.2 }),
        assignment('b1', { '2026-05': 0.5 }),
      ],
      monthKeys: MONTHS,
    })
    expect(result.rows).toEqual([
      {
        projectId: 'a',
        projectCode: 'P001',
        projectName: '案件A',
        monthly: { '2026-04': 0.5, '2026-05': 0.2 },
        total: 0.7,
      },
      {
        projectId: 'b',
        projectCode: 'P002',
        projectName: '案件B',
        monthly: { '2026-05': 0.5 },
        total: 0.5,
      },
    ])
    expect(result.monthTotals).toEqual({
      '2026-04': 0.5,
      '2026-05': 0.7,
      '2026-06': 0,
    })
    expect(result.total).toBe(1.2)
  })

  it('浮動小数点の加算誤差を0.01刻みで丸める（0.1+0.2が0.30になる）', () => {
    const result = buildMyWorkOverview({
      memberId: ME,
      projects,
      assignments: [
        assignment('a11', { '2026-04': 0.1 }),
        assignment('a12', { '2026-04': 0.2 }),
      ],
      monthKeys: MONTHS,
    })
    expect(result.rows[0]?.monthly['2026-04']).toBe(0.3)
    expect(result.monthTotals['2026-04']).toBe(0.3)
  })

  it('並びは合計の大きい順、同値は案件コード昇順で入力順に依存しない', () => {
    const a = assignment('a11', { '2026-04': 0.4 })
    const b = assignment('b1', { '2026-04': 0.4 })
    const forward = buildMyWorkOverview({
      memberId: ME,
      projects,
      assignments: [a, b],
      monthKeys: MONTHS,
    })
    const reversed = buildMyWorkOverview({
      memberId: ME,
      projects,
      assignments: [b, a],
      monthKeys: MONTHS,
    })
    expect(forward.rows.map((r) => r.projectCode)).toEqual(['P001', 'P002'])
    expect(reversed.rows).toEqual(forward.rows)
  })

  it('反証: 他人のアサインは数えない', () => {
    const result = buildMyWorkOverview({
      memberId: ME,
      projects,
      assignments: [assignment('a11', { '2026-04': 0.9 }, 'someone-else')],
      monthKeys: MONTHS,
    })
    expect(result.rows).toEqual([])
    expect(result.total).toBe(0)
  })

  it('反証: 対象月の外・0・負・非数の配分は行にも合計にも入れない', () => {
    const result = buildMyWorkOverview({
      memberId: ME,
      projects,
      assignments: [
        assignment('a11', {
          '2025-12': 0.8,
          '2026-04': 0,
          '2026-05': -0.2,
          '2026-06': Number.NaN,
        }),
      ],
      monthKeys: MONTHS,
    })
    expect(result.rows).toEqual([])
    expect(result.monthTotals).toEqual({
      '2026-04': 0,
      '2026-05': 0,
      '2026-06': 0,
    })
  })

  it('反証: ルート案件を辿れないタスク（孤児）は集計に含めない', () => {
    const result = buildMyWorkOverview({
      memberId: ME,
      projects: [
        ...projects,
        { id: 'orphan', code: 'X', name: '孤児', parentId: 'missing' },
      ],
      assignments: [
        assignment('orphan', { '2026-04': 0.5 }),
        assignment('unknown-task', { '2026-04': 0.5 }),
      ],
      monthKeys: MONTHS,
    })
    expect(result.rows).toEqual([])
    expect(result.monthTotals['2026-04']).toBe(0)
  })

  it('担当者が未紐づけなら空（月合計は0で埋める）', () => {
    const result = buildMyWorkOverview({
      memberId: null,
      projects,
      assignments: [assignment('a11', { '2026-04': 0.5 })],
      monthKeys: MONTHS,
    })
    expect(result).toEqual({
      rows: [],
      monthTotals: { '2026-04': 0, '2026-05': 0, '2026-06': 0 },
      total: 0,
    })
  })
})
