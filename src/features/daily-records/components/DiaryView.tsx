import { cn } from '@/lib/utils'
import type { DailyRecord } from '@/shared/types/daily-record'
import { isActualDate } from '@/shared/utils/daily-record-utils'
import { buildDiaryRows } from '../utils/month-summary'
import {
  formatDayLabel,
  formatDuration,
  formatMinute,
} from '../utils/record-time'
import { NoteText } from './NoteText'

interface DiaryViewProps {
  /** 表示する日付（昇順） */
  days: string[]
  records: DailyRecord[]
  /** 業務日付の今日。これより前の日が実績 */
  asOf: string
  projectLabel: (projectId: string | null) => string
  projectColorClass: (projectId: string | null) => string
  /** 日付を押したとき（その日の時間軸へ移る） */
  onOpenDay: (date: string) => void
  /** 枠を押したとき（編集ダイアログを開く） */
  onOpenRecord: (record: DailyRecord) => void
}

/**
 * 日記ビュー。日付ごとに、その日の枠（時刻・案件・メモ）を読み下す。
 *
 * - 記録の無い日は、過ぎた平日だけ「記録なし」と出す（記入漏れに気づけるように）。
 *   続いている分は1行にまとめる。土日とこれからの日は、記録があるときだけ出す
 * - メモは読める枠だけ本文を出す。読めない枠には何も出さない（有無も分からないため）
 */
export function DiaryView({
  days,
  records,
  asOf,
  projectLabel,
  projectColorClass,
  onOpenDay,
  onOpenRecord,
}: DiaryViewProps) {
  const rows = buildDiaryRows(records, days, asOf)

  if (rows.length === 0) {
    return (
      <p className="py-8 text-center text-muted-foreground text-sm">
        この月の記録はまだありません。
      </p>
    )
  }

  return (
    <ol className="divide-y divide-border rounded-lg border border-border bg-card">
      {rows.map((row) => {
        if (row.kind === 'gap') {
          return (
            <li
              key={`gap-${row.from}`}
              data-testid={`diary-gap-${row.from}`}
              className="grid gap-x-4 gap-y-1 px-4 py-2 text-muted-foreground text-sm sm:grid-cols-[9rem_1fr]"
            >
              <button
                type="button"
                onClick={() => onOpenDay(row.from)}
                className="rounded text-left underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
              >
                {row.count === 1
                  ? formatDayLabel(row.from)
                  : `${formatDayLabel(row.from)}〜${formatDayLabel(row.to)}`}
                {/* 見えている文字を読み上げ名の先頭に保つ（WCAG 2.5.3） */}
                <span className="sr-only">
                  {row.count === 1
                    ? 'の時間軸を開く'
                    : '（最初の日の時間軸を開く）'}
                </span>
              </button>
              <p>記録なし{row.count > 1 && `（平日${row.count}日）`}</p>
            </li>
          )
        }
        const day = row.day
        const isToday = day.date === asOf
        return (
          <li
            key={day.date}
            data-testid={`diary-day-${day.date}`}
            className="grid gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[9rem_1fr]"
          >
            <div className="flex items-baseline gap-2 sm:block">
              <button
                type="button"
                onClick={() => onOpenDay(day.date)}
                className={cn(
                  'rounded text-left font-medium text-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring',
                  isToday && 'text-primary',
                )}
              >
                {formatDayLabel(day.date)}
                {isToday && '・今日'}
                <span className="sr-only">の時間軸を開く</span>
              </button>
              <p className="text-muted-foreground text-xs tabular-nums">
                {day.totalMinutes > 0 ? formatDuration(day.totalMinutes) : ''}
              </p>
            </div>
            <ul className="space-y-2">
              {day.entries.map(({ record, slice }) => {
                const scheduled = !isActualDate(day.date, asOf)
                return (
                  <li key={record.id} className="text-sm">
                    <button
                      type="button"
                      onClick={() => onOpenRecord(record)}
                      className="flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded text-left hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <span className="w-28 shrink-0 tabular-nums">
                        {slice.continuesFromPrevDay && '前日〜'}
                        {formatMinute(slice.startMinute)}〜
                        {formatMinute(slice.endMinute, { asEnd: true })}
                        {slice.continuesToNextDay && '〜翌日'}
                      </span>
                      <span
                        aria-hidden
                        className={cn(
                          'h-3 w-3 shrink-0 rounded-sm border border-border',
                          projectColorClass(record.projectId),
                        )}
                      />
                      <span className="break-all">
                        {projectLabel(record.projectId)}
                      </span>
                      {scheduled && (
                        <span className="rounded border border-border border-dashed px-1 text-muted-foreground text-xs">
                          予定
                        </span>
                      )}
                      {record.enteredAsProxy && (
                        <span className="text-muted-foreground text-xs">
                          代理入力
                          {record.enteredByName
                            ? `（${record.enteredByName}）`
                            : ''}
                        </span>
                      )}
                    </button>
                    {record.canReadNote && record.note && (
                      <NoteText
                        note={record.note}
                        className="mt-0.5 text-muted-foreground sm:ml-[7.5rem]"
                      />
                    )}
                  </li>
                )
              })}
            </ul>
          </li>
        )
      })}
    </ol>
  )
}
