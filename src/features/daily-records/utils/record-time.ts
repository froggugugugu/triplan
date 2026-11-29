/**
 * 作業記録の画面で使う、日付と時刻の小さな計算（純関数）。
 *
 * 枠は「開始日＋その0時からの分」で持つが、画面の操作（移動・伸縮・重なりの判定）は
 * 絶対軸（1970-01-01 の0時からの分）で行う。ここで両者を行き来する。
 * 暦の計算は UTC で行い、ブラウザのタイムゾーンの影響を受けない
 */

import {
  DEFAULT_RECORD_MINUTES,
  MINUTES_PER_DAY,
  RECORD_SNAP_MINUTES,
} from '@/shared/types/daily-record'
import {
  type RecordSpan,
  toAbsoluteRange,
} from '@/shared/utils/daily-record-utils'
import { fitRangeToGap, type MinuteRange } from './timeline-layout'

const DAY_MS = 86_400_000
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'] as const

/** "YYYY-MM-DD" に日数を足す */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10)
}

/** その日を含む週の月曜日 */
export function startOfWeek(date: string): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay()
  return addDays(date, day === 0 ? -6 : 1 - day)
}

/** `from` から `count` 日ぶんの日付 */
export function listDays(from: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addDays(from, i))
}

/** "YYYY-MM-DD" として正しい日付か（暦に無い日は偽） */
export function isDateOnly(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const time = Date.parse(`${value}T00:00:00Z`)
  return (
    !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value
  )
}

/** 列見出し用の日付（例: 「11/10（火）」） */
export function formatDayLabel(date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}（${WEEKDAYS[d.getUTCDay()]}）`
}

/** その日の0時の絶対分 */
export function dayStartAbsolute(date: string): number {
  return toAbsoluteRange({ workDate: date, startMinute: 0, endMinute: 0 }).start
}

/**
 * 分を時刻へ（例: 540 → "9:00"）。1440以上は翌日以降なので「翌」「N日後」を付ける。
 * 終了時刻の 1440 ちょうどは "24:00" と書く
 */
export function formatMinute(minute: number, { asEnd = false } = {}): string {
  if (asEnd && minute === MINUTES_PER_DAY) return '24:00'
  const day = Math.floor(minute / MINUTES_PER_DAY)
  const rest = minute - day * MINUTES_PER_DAY
  const time = `${Math.floor(rest / 60)}:${String(rest % 60).padStart(2, '0')}`
  if (day <= 0) return time
  return day === 1 ? `翌${time}` : `${day}日後${time}`
}

/** 分の長さ（例: 90 → "1時間30分"、60 → "1時間"、45 → "45分"） */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m}分`
  return m === 0 ? `${h}時間` : `${h}時間${m}分`
}

/** 絶対軸の区間を、枠の持ち方（開始日＋分）へ戻す */
export function toRecordSpan(range: MinuteRange): RecordSpan {
  const dayIndex = Math.floor(range.start / MINUTES_PER_DAY)
  const startMinute = range.start - dayIndex * MINUTES_PER_DAY
  return {
    workDate: new Date(dayIndex * DAY_MS).toISOString().slice(0, 10),
    startMinute,
    endMinute: startMinute + (range.end - range.start),
  }
}

/**
 * その日に新しく作る枠の既定の時間帯。その日の最後の枠の終わり（無ければ 9:00）から1時間。
 * 隣の枠に当たるなら手前で縮め、入らなければその日の最初の空きへ置く。空きが無ければ null
 */
export function defaultNewRange(
  date: string,
  occupied: readonly MinuteRange[],
): MinuteRange | null {
  const dayStart = dayStartAbsolute(date)
  const bounds = { start: dayStart, end: dayStart + MINUTES_PER_DAY }
  const endsToday = occupied
    .map((r) => r.end)
    .filter((end) => end > bounds.start && end < bounds.end)
  const preferred =
    endsToday.length > 0 ? Math.max(...endsToday) : dayStart + 9 * 60
  const candidates = [preferred]
  for (let at = bounds.start; at < bounds.end; at += RECORD_SNAP_MINUTES) {
    candidates.push(at)
  }
  for (const start of candidates) {
    const fitted = fitRangeToGap(
      { start, end: start + DEFAULT_RECORD_MINUTES },
      occupied,
      bounds,
    )
    if (fitted) return fitted
  }
  return null
}
