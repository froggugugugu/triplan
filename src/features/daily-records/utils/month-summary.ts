/**
 * 月の振り返り（日記ビュー）で使う集計（純関数）。
 *
 * 枠は 0 時で分けて、欠片ごとに計上日の月と「実績か予定か」を決める（サーバーの再集計と同じ分け方）。
 * 月をまたぐ枠は、表示中の月にかかる部分だけを数える
 */

import {
  isActualDate,
  type RecordSpan,
  splitRecordByDay,
} from '@/shared/utils/daily-record-utils'
import { addDays } from './record-time'
import {
  type DaySlice,
  sliceRecordForDay,
  type TimelineRecord,
} from './timeline-layout'

/** "YYYY-MM-DD" または "YYYY-MM" から、その月の初日・末日と日付の一覧を作る */
export function monthOf(date: string): {
  month: string
  from: string
  to: string
  days: string[]
} {
  const month = date.slice(0, 7)
  const from = `${month}-01`
  const [year, monthNumber] = month.split('-').map(Number) as [number, number]
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  const days = Array.from({ length: lastDay }, (_, i) => addDays(from, i))
  return { month, from, to: days.at(-1) ?? from, days }
}

/** 月を前後へ動かし、その月の1日を返す */
export function addMonths(date: string, months: number): string {
  const [year, monthNumber] = date.slice(0, 7).split('-').map(Number) as [
    number,
    number,
  ]
  return new Date(Date.UTC(year, monthNumber - 1 + months, 1))
    .toISOString()
    .slice(0, 10)
}

/** 見出し用の月（例: 「2026年11月」） */
export function formatMonthLabel(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number)
  return `${year}年${monthNumber}月`
}

export type SummaryRecord = RecordSpan & { projectId: string | null }

export type MinutesByKind = {
  /** 過ぎた日の分（実績） */
  actualMinutes: number
  /** 今日以降の分（予定） */
  scheduledMinutes: number
}

export type MonthSummary = {
  /** 案件ごとの時間 */
  projects: Map<string, MinutesByKind>
  /** 案件を選んでいない枠。`actualCount` は実績にかかる枠の数 */
  unclassified: MinutesByKind & { actualCount: number }
  /** 案件のある枠の合計 */
  total: MinutesByKind
  /** 1分でも記録のある日の数（未分類も含む） */
  recordedDays: number
}

/** 表示中の月にかかる部分だけを、案件別・実績／予定別に合計する */
export function summarizeMonth(
  records: readonly SummaryRecord[],
  month: string,
  asOf: string,
): MonthSummary {
  const projects = new Map<string, MinutesByKind>()
  const unclassified = { actualMinutes: 0, scheduledMinutes: 0, actualCount: 0 }
  const total = { actualMinutes: 0, scheduledMinutes: 0 }
  const recorded = new Set<string>()

  for (const record of records) {
    let hasActualPiece = false
    for (const piece of splitRecordByDay(record)) {
      if (piece.date.slice(0, 7) !== month) continue
      recorded.add(piece.date)
      const actual = isActualDate(piece.date, asOf)
      const key = actual ? 'actualMinutes' : 'scheduledMinutes'
      if (record.projectId === null) {
        unclassified[key] += piece.minutes
        if (actual) hasActualPiece = true
        continue
      }
      const entry = projects.get(record.projectId) ?? {
        actualMinutes: 0,
        scheduledMinutes: 0,
      }
      entry[key] += piece.minutes
      projects.set(record.projectId, entry)
      total[key] += piece.minutes
    }
    if (record.projectId === null && hasActualPiece) unclassified.actualCount++
  }
  return { projects, unclassified, total, recordedDays: recorded.size }
}

export type DiaryEntry<R extends TimelineRecord> = {
  record: R
  slice: DaySlice
}

export type DiaryDay<R extends TimelineRecord> = {
  date: string
  /** その日の合計（未分類も含む） */
  totalMinutes: number
  entries: DiaryEntry<R>[]
}

/**
 * 日付ごとに、その日にかかる枠を開始の早い順に並べる。日をまたぐ枠は、かかる日それぞれに出す
 */
export function buildDiaryDays<R extends TimelineRecord>(
  records: readonly R[],
  days: readonly string[],
): DiaryDay<R>[] {
  return days.map((date) => {
    const entries: DiaryEntry<R>[] = []
    for (const record of records) {
      const slice = sliceRecordForDay(record, date)
      if (slice) entries.push({ record, slice })
    }
    entries.sort((a, b) => a.slice.startMinute - b.slice.startMinute)
    return {
      date,
      totalMinutes: entries.reduce(
        (sum, e) => sum + (e.slice.endMinute - e.slice.startMinute),
        0,
      ),
      entries,
    }
  })
}

export type DiaryRow<R extends TimelineRecord> =
  | { kind: 'day'; day: DiaryDay<R> }
  /** 記録の無い、過ぎた平日の並び（間の土日は数えない） */
  | { kind: 'gap'; from: string; to: string; count: number }

/**
 * 日記に出す行を作る。記録のある日は1日ずつ、記録の無い過ぎた平日は続いている分を1行にまとめる
 * （使い始めの月に「記録なし」が何十行も並ばないように）。
 * 記録の無い土日・今日・これからの日は出さない
 */
export function buildDiaryRows<R extends TimelineRecord>(
  records: readonly R[],
  days: readonly string[],
  asOf: string,
): DiaryRow<R>[] {
  const rows: DiaryRow<R>[] = []
  for (const day of buildDiaryDays(records, days)) {
    if (day.entries.length > 0) {
      rows.push({ kind: 'day', day })
      continue
    }
    if (!isActualDate(day.date, asOf) || isWeekend(day.date)) continue
    const last = rows.at(-1)
    if (last?.kind === 'gap') {
      last.to = day.date
      last.count++
    } else {
      rows.push({ kind: 'gap', from: day.date, to: day.date, count: 1 })
    }
  }
  return rows
}

/** 土曜・日曜か（記録の無い日を「記入漏れかもしれない」と出すかの判断に使う） */
export function isWeekend(date: string): boolean {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay()
  return day === 0 || day === 6
}
