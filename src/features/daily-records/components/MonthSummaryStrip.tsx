import { cn } from '@/lib/utils'
import { formatDuration } from '../utils/record-time'
import type { MonthSummaryRow } from './MonthSummaryCard'

interface MonthSummaryStripProps {
  monthLabel: string
  rows: MonthSummaryRow[]
  unclassified: { actualMinutes: number; actualCount: number }
  total: { actualMinutes: number }
  totalManMonths: number
  /** 月次締めが済んでいるか */
  closed: boolean
  /** その月の枠を読み込んでいる途中か（途中の数字を「実績なし」と見せないため） */
  loading?: boolean
  /** 「日記で見る」を押したとき */
  onOpenDiary: () => void
}

/**
 * 月の集計の細い帯。時間軸（日・週）の上に常に出し、その月の案件ごとの実績を一目で見せる。
 * 中身は日記の「月のまとめ」と同じ数字で、これからの予定と記録のある日数は省く（日記で見る）
 */
export function MonthSummaryStrip({
  monthLabel,
  rows,
  unclassified,
  total,
  totalManMonths,
  closed,
  loading = false,
  onOpenDiary,
}: MonthSummaryStripProps) {
  return (
    <section
      aria-label={`${monthLabel}の集計`}
      className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground text-xs"
    >
      <h2 className="font-medium text-foreground">
        {monthLabel}の実績{closed && '（締め済み）'}
      </h2>
      {loading ? (
        <p role="status">読み込み中…</p>
      ) : rows.length === 0 ? (
        <p>まだありません</p>
      ) : (
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {rows.map((row) => (
            <li key={row.projectId} className="flex items-center gap-1.5">
              <span
                aria-hidden
                className={cn(
                  'h-2.5 w-2.5 shrink-0 rounded-sm border border-border',
                  row.colorClass,
                )}
              />
              <span className="max-w-48 truncate" title={row.label}>
                {row.label}
              </span>
              <span className="text-foreground tabular-nums">
                {formatDuration(row.actualMinutes)}
              </span>
              <span className="tabular-nums">
                （{row.actualManMonths.toFixed(2)}
                {row.planManMonths !== null &&
                  ` / 計画 ${row.planManMonths.toFixed(2)}`}
                人月）
              </span>
            </li>
          ))}
          <li className="flex items-center gap-1.5 border-border border-l pl-4">
            <span>合計</span>
            <span className="font-medium text-foreground tabular-nums">
              {formatDuration(total.actualMinutes)}
            </span>
            <span className="tabular-nums">
              （{totalManMonths.toFixed(2)}人月）
            </span>
          </li>
        </ul>
      )}
      {!loading && unclassified.actualCount > 0 && (
        <p role="status">
          未分類 {unclassified.actualCount}件（
          {formatDuration(unclassified.actualMinutes)}
          ）は月次実績に入りません
        </p>
      )}
      <button
        type="button"
        onClick={onOpenDiary}
        className="rounded underline underline-offset-2 hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
      >
        日記で見る
      </button>
    </section>
  )
}
