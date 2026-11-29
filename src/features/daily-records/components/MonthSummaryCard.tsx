import { cn } from '@/lib/utils'
import { Card, CardContent } from '@/shared/components/ui/card'
import { formatDuration } from '../utils/record-time'

export interface MonthSummaryRow {
  projectId: string
  label: string
  colorClass: string
  /** 過ぎた日の時間（分） */
  actualMinutes: number
  /** 今日以降の予定（分） */
  scheduledMinutes: number
  /** 実績の人月換算（0.01刻み） */
  actualManMonths: number
  /** その月の計画値（人月）。アサインが無ければ null */
  planManMonths: number | null
}

interface MonthSummaryCardProps {
  monthLabel: string
  rows: MonthSummaryRow[]
  unclassified: {
    actualMinutes: number
    scheduledMinutes: number
    actualCount: number
  }
  total: { actualMinutes: number; scheduledMinutes: number }
  totalManMonths: number
  recordedDays: number
  /** 月次締めが済んでいるか */
  closed: boolean
}

function hours(minutes: number): string {
  return minutes === 0 ? '—' : formatDuration(minutes)
}

/**
 * 月の案件別サマリー。過ぎた日の時間（実績）と人月換算、その月の計画値、これからの予定を並べる。
 * 案件を選んでいない時間は月次実績に入らないので、別の行で示す
 */
export function MonthSummaryCard({
  monthLabel,
  rows,
  unclassified,
  total,
  totalManMonths,
  recordedDays,
  closed,
}: MonthSummaryCardProps) {
  const hasUnclassified =
    unclassified.actualMinutes > 0 || unclassified.scheduledMinutes > 0
  const empty = rows.length === 0 && !hasUnclassified

  return (
    <Card>
      <CardContent className="space-y-3 py-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold text-base">{monthLabel}のまとめ</h2>
          <p className="text-muted-foreground text-sm">
            記録のある日: {recordedDays}日{closed && '（締め済み）'}
          </p>
        </div>
        {empty ? (
          <p className="text-muted-foreground text-sm">
            この月の記録はまだありません。
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[32rem] text-sm">
              <caption className="sr-only">{monthLabel}の案件別の時間</caption>
              <thead>
                <tr className="border-border border-b text-muted-foreground">
                  <th scope="col" className="py-1.5 pr-2 text-left font-normal">
                    案件
                  </th>
                  <th
                    scope="col"
                    className="px-2 py-1.5 text-right font-normal"
                  >
                    実績
                  </th>
                  <th
                    scope="col"
                    className="px-2 py-1.5 text-right font-normal"
                  >
                    人月換算
                  </th>
                  <th
                    scope="col"
                    className="px-2 py-1.5 text-right font-normal"
                  >
                    計画（人月）
                  </th>
                  <th
                    scope="col"
                    className="py-1.5 pl-2 text-right font-normal"
                  >
                    これからの予定
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.projectId} className="border-border border-b">
                    <th
                      scope="row"
                      className="py-1.5 pr-2 text-left font-normal"
                    >
                      <span className="flex items-center gap-2">
                        <span
                          aria-hidden
                          className={cn(
                            'h-3 w-3 shrink-0 rounded-sm border border-border',
                            row.colorClass,
                          )}
                        />
                        <span className="break-all">{row.label}</span>
                      </span>
                    </th>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {hours(row.actualMinutes)}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {row.actualManMonths.toFixed(2)}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {row.planManMonths === null
                        ? '計画なし'
                        : row.planManMonths.toFixed(2)}
                    </td>
                    <td className="py-1.5 pl-2 text-right tabular-nums">
                      {hours(row.scheduledMinutes)}
                    </td>
                  </tr>
                ))}
                {hasUnclassified && (
                  <tr className="border-border border-b text-muted-foreground">
                    <th
                      scope="row"
                      className="py-1.5 pr-2 text-left font-normal"
                    >
                      未分類（月次実績に入りません）
                    </th>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {hours(unclassified.actualMinutes)}
                    </td>
                    <td className="px-2 py-1.5 text-right">—</td>
                    <td className="px-2 py-1.5 text-right">—</td>
                    <td className="py-1.5 pl-2 text-right tabular-nums">
                      {hours(unclassified.scheduledMinutes)}
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className="font-medium">
                  <th scope="row" className="py-1.5 pr-2 text-left font-medium">
                    合計（案件のある時間）
                  </th>
                  <td className="px-2 py-1.5 text-right tabular-nums">
                    {hours(total.actualMinutes)}
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">
                    {totalManMonths.toFixed(2)}
                  </td>
                  <td className="px-2 py-1.5" />
                  <td className="py-1.5 pl-2 text-right tabular-nums">
                    {hours(total.scheduledMinutes)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        {unclassified.actualCount > 0 && (
          <p className="text-muted-foreground text-sm">
            未分類の実績が{unclassified.actualCount}件（
            {formatDuration(unclassified.actualMinutes)}
            ）あります。案件を選ぶと月次実績に入ります。
          </p>
        )}
      </CardContent>
    </Card>
  )
}
