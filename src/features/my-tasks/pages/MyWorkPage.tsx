import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { InfoTip } from '@/shared/components/InfoTip'
import { MyWorkTabs } from '@/shared/components/MyWorkTabs'
import { PageHeader } from '@/shared/components/PageHeader'
import { Button } from '@/shared/components/ui/button'
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/shared/components/ui/card'
import { getFiscalYearMonthKeys } from '@/shared/utils/budget-utils'
import { buildMyWorkOverview } from '@/shared/utils/my-work-utils'
import {
  useAppStore,
  useAssignmentStore,
  useAuthStore,
  useMembersStore,
  useProjectsStore,
} from '@/stores'

/** 浮動小数点の比較用（docs/development-patterns.md §3.2） */
const EPSILON = 0.001

function monthLabel(monthKey: string): string {
  return `${Number(monthKey.slice(5))}月`
}

/**
 * マイワークの入口「自分のアサイン」。postgresモード専用。
 *
 * 担当者本人が「どの案件に、どの月に、どれくらい入っているか」を一目で掴むための画面。
 * 既存のアサイン画面は案件単位・PM視点で、本人が自分の配分を横断で見る場所が無かった。
 * **金額は一切表示しない**（協力会社の担当者にも開けるようにするため）。読み取り専用
 */
export function MyWorkPage() {
  const currentUser = useAuthStore((s) => s.currentUser)
  const fiscalYear = useAppStore((s) => s.fiscalYear)
  const fiscalYearStartMonth = useAppStore((s) => s.fiscalYearStartMonth)
  const projects = useProjectsStore((s) => s.projects)
  const loadProjects = useProjectsStore((s) => s.loadProjects)
  const assignments = useAssignmentStore((s) => s.assignments)
  const loadAssignments = useAssignmentStore((s) => s.loadAssignments)
  const members = useMembersStore((s) => s.members)
  const loadMembers = useMembersStore((s) => s.loadMembers)

  useEffect(() => {
    loadProjects()
    loadAssignments()
    loadMembers()
  }, [loadProjects, loadAssignments, loadMembers])

  // 「今月」はマウント時に一度だけ確定する（レンダーごとに揺れない決定論）
  const [currentMonth] = useState(() => {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  })

  const memberId = currentUser?.memberId ?? null
  const monthKeys = useMemo(
    () => getFiscalYearMonthKeys(fiscalYear, fiscalYearStartMonth),
    [fiscalYear, fiscalYearStartMonth],
  )
  const overview = useMemo(
    () => buildMyWorkOverview({ memberId, projects, assignments, monthKeys }),
    [memberId, projects, assignments, monthKeys],
  )
  // 今月の実績（人月）。作業記録から集計された値と、月次実績で入力された値。未入力の案件は持たない
  const actualByProject = useMemo(() => {
    const result = new Map<string, number>()
    for (const a of assignments) {
      if (a.memberId !== memberId) continue
      const value = a.actualMonthlyValues?.[currentMonth]
      if (value === undefined) continue
      result.set(a.projectId, (result.get(a.projectId) ?? 0) + value)
    }
    return result
  }, [assignments, memberId, currentMonth])
  // 稼働上限（未設定は1.00）。担当者マスタを読めないロールでも1.00で表示できる
  const capacity = useMemo(
    () => members.find((m) => m.id === memberId)?.capacityRatio ?? 1,
    [members, memberId],
  )

  if (!memberId) {
    return (
      <div className="space-y-4">
        <MyWorkTabs />
        <PageHeader title="自分のアサイン" />
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground text-sm">
            <p>
              ログインユーザーに担当者が紐づいていないため、アサインを表示できません。
            </p>
            <p className="mt-1">
              管理者にユーザー管理画面での担当者の紐づけを依頼してください
            </p>
          </CardContent>
        </Card>
      </div>
    )
  }

  const showsCurrentMonth = monthKeys.includes(currentMonth)
  const currentTotal = overview.monthTotals[currentMonth] ?? 0
  const currentRows = overview.rows.filter(
    (row) => (row.monthly[currentMonth] ?? 0) > 0,
  )
  const free = Math.max(0, capacity - currentTotal)
  const isOver = (total: number) => total > capacity + EPSILON

  return (
    <div className="space-y-4">
      <MyWorkTabs />
      <PageHeader
        title="自分のアサイン"
        description={`${fiscalYear}年度の配分を、案件別・月別に表示します。`}
        titleAddon={
          <InfoTip label="この画面の数字について">
            数字は計画の配分（人月）です。配分を変えるのはプロジェクトの担当者（PM）で、この画面は読み取り専用です。上限は自分の稼働上限（
            {capacity.toFixed(2)}人月/月）です。
          </InfoTip>
        }
        actions={
          <>
            <Button asChild size="sm">
              <Link to="/daily-records">今日の作業を記録</Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link to="/daily-records?view=diary">今月のまとめ</Link>
            </Button>
          </>
        }
      />

      {showsCurrentMonth && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex flex-wrap items-baseline gap-x-3 text-base">
              今月（{monthLabel(currentMonth)}）
              <span
                className={cn(
                  'text-sm font-normal tabular-nums',
                  isOver(currentTotal)
                    ? 'text-destructive'
                    : 'text-muted-foreground',
                )}
              >
                {currentTotal.toFixed(2)} / 上限 {capacity.toFixed(2)} 人月
                {isOver(currentTotal) && '（超過）'}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {currentRows.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                今月の配分はありません
              </p>
            ) : (
              <ul className="space-y-2">
                {currentRows.map((row) => {
                  const value = row.monthly[currentMonth] ?? 0
                  return (
                    <li
                      key={row.projectId}
                      className="grid grid-cols-[minmax(0,16rem)_1fr_auto] items-center gap-3 text-sm"
                    >
                      <Link
                        to={`/project-summary?projectId=${row.projectId}`}
                        className="truncate hover:text-primary hover:underline"
                        title={`${row.projectCode} ${row.projectName}`}
                      >
                        <span className="mr-2 font-mono text-muted-foreground text-xs">
                          {row.projectCode}
                        </span>
                        {row.projectName}
                      </Link>
                      {/* 棒は上限に対する割合。数値を右に必ず併記する（色・長さだけに頼らない） */}
                      <div
                        className="h-2 overflow-hidden rounded-full bg-muted"
                        aria-hidden="true"
                      >
                        <div
                          className="h-full rounded-full bg-primary"
                          style={{
                            width: `${Math.min(100, (value / capacity) * 100)}%`,
                          }}
                        />
                      </div>
                      <span className="text-right tabular-nums">
                        {value.toFixed(2)}
                        {actualByProject.has(row.projectId) && (
                          <span className="ml-2 text-muted-foreground text-xs">
                            実績{' '}
                            {(actualByProject.get(row.projectId) ?? 0).toFixed(
                              2,
                            )}
                          </span>
                        )}
                      </span>
                    </li>
                  )
                })}
                <li className="grid grid-cols-[minmax(0,16rem)_1fr_auto] items-center gap-3 text-muted-foreground text-sm">
                  <span>空き</span>
                  <span />
                  <span className="w-12 text-right tabular-nums">
                    {free.toFixed(2)}
                  </span>
                </li>
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">月別の配分（人月）</CardTitle>
        </CardHeader>
        <CardContent>
          {overview.rows.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              今年度に配分されたプロジェクトはありません
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-muted-foreground text-xs [&>th]:break-keep">
                    <th className="py-2 pr-3 text-left font-medium">
                      プロジェクト
                    </th>
                    {monthKeys.map((month) => (
                      <th
                        key={month}
                        scope="col"
                        className={cn(
                          'px-2 py-2 text-right font-medium',
                          month === currentMonth && 'bg-primary/5 text-primary',
                        )}
                      >
                        {monthLabel(month)}
                      </th>
                    ))}
                    <th className="py-2 pl-3 text-right font-medium">合計</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.rows.map((row) => (
                    <tr key={row.projectId} className="border-b border-border">
                      <th
                        scope="row"
                        className="min-w-[10rem] py-2 pr-3 text-left font-normal"
                      >
                        <Link
                          to={`/project-summary?projectId=${row.projectId}`}
                          className="hover:text-primary hover:underline"
                        >
                          <span className="mr-2 font-mono text-muted-foreground text-xs">
                            {row.projectCode}
                          </span>
                          {row.projectName}
                        </Link>
                      </th>
                      {monthKeys.map((month) => {
                        const value = row.monthly[month]
                        return (
                          <td
                            key={month}
                            className={cn(
                              'whitespace-nowrap px-2 py-2 text-right text-xs tabular-nums',
                              month === currentMonth && 'bg-primary/5',
                            )}
                          >
                            {value ? (
                              value.toFixed(2)
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                        )
                      })}
                      <td className="whitespace-nowrap py-2 pl-3 text-right text-xs tabular-nums">
                        {row.total.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="font-medium">
                    <th scope="row" className="py-2 pr-3 text-left">
                      月合計
                    </th>
                    {monthKeys.map((month) => {
                      const total = overview.monthTotals[month] ?? 0
                      return (
                        <td
                          key={month}
                          className={cn(
                            'whitespace-nowrap px-2 py-2 text-right text-xs tabular-nums',
                            month === currentMonth && 'bg-primary/5',
                            isOver(total) && 'text-destructive',
                          )}
                        >
                          {total.toFixed(2)}
                          {/* 超過は色だけでなく文字でも示す */}
                          {isOver(total) && (
                            <span className="ml-1 text-[10px]">超過</span>
                          )}
                        </td>
                      )
                    })}
                    <td className="whitespace-nowrap py-2 pl-3 text-right text-xs tabular-nums">
                      {overview.total.toFixed(2)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
