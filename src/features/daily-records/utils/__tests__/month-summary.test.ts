import { describe, expect, it } from 'vitest'
import {
  addMonths,
  buildDiaryDays,
  buildDiaryRows,
  formatMonthLabel,
  isWeekend,
  monthOf,
  summarizeMonth,
} from '../month-summary'

const P1 = '11111111-1111-4111-8111-111111111111'
const P2 = '22222222-2222-4222-8222-222222222222'

function rec(
  id: string,
  workDate: string,
  startMinute: number,
  endMinute: number,
  projectId: string | null = P1,
) {
  return { id, workDate, startMinute, endMinute, projectId }
}

describe('monthOf / addMonths / formatMonthLabel', () => {
  it('月の初日・末日・日数を返す（うるう年の2月は29日）', () => {
    expect(monthOf('2026-11-18')).toMatchObject({
      month: '2026-11',
      from: '2026-11-01',
      to: '2026-11-30',
    })
    expect(monthOf('2028-02-10').days).toHaveLength(29)
    expect(monthOf('2027-02-10').days).toHaveLength(28)
  })

  it('月を動かすと1日になり、年をまたげる（31日から動かしても月が飛ばない）', () => {
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-01')
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-01')
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-01')
    expect(addMonths('2026-01-05', -1)).toBe('2025-12-01')
  })

  it('見出しの月', () => {
    expect(formatMonthLabel('2026-04')).toBe('2026年4月')
  })
})

describe('summarizeMonth', () => {
  const asOf = '2026-11-20'

  it('案件ごとに、過ぎた日は実績・今日以降は予定として合計する', () => {
    const summary = summarizeMonth(
      [
        rec('a', '2026-11-18', 540, 660), // 実績 2h
        rec('b', '2026-11-19', 540, 600, P2), // 実績 1h
        rec('c', '2026-11-20', 540, 600), // 今日 = 予定 1h
        rec('d', '2026-11-25', 540, 720), // 予定 3h
      ],
      '2026-11',
      asOf,
    )
    expect(summary.projects.get(P1)).toEqual({
      actualMinutes: 120,
      scheduledMinutes: 240,
    })
    expect(summary.projects.get(P2)).toEqual({
      actualMinutes: 60,
      scheduledMinutes: 0,
    })
    expect(summary.total).toEqual({ actualMinutes: 180, scheduledMinutes: 240 })
    expect(summary.recordedDays).toBe(4)
  })

  it('未分類は案件の合計に入れず、実績にかかる枠の数を数える', () => {
    const summary = summarizeMonth(
      [
        rec('a', '2026-11-18', 540, 600, null),
        rec('b', '2026-11-19', 540, 630, null),
        rec('c', '2026-11-25', 540, 600, null), // 予定は件数に数えない
        rec('d', '2026-11-18', 600, 660),
      ],
      '2026-11',
      asOf,
    )
    expect(summary.unclassified).toEqual({
      actualMinutes: 150,
      scheduledMinutes: 60,
      actualCount: 2,
    })
    expect(summary.total.actualMinutes).toBe(60)
  })

  it('反証: 月をまたぐ枠は、表示中の月にかかる部分だけを数える', () => {
    // 10/31 22:00 〜 11/1 2:00
    const records = [rec('a', '2026-10-31', 1320, 1560)]
    expect(summarizeMonth(records, '2026-11', asOf).projects.get(P1)).toEqual({
      actualMinutes: 120,
      scheduledMinutes: 0,
    })
    expect(summarizeMonth(records, '2026-10', asOf).projects.get(P1)).toEqual({
      actualMinutes: 120,
      scheduledMinutes: 0,
    })
    expect(summarizeMonth(records, '2026-12', asOf).projects.size).toBe(0)
  })

  it('反証: 今日をまたぐ枠は、0時より前だけが実績になる', () => {
    // 11/19 23:00 〜 11/20 1:00（今日は 11/20）
    const summary = summarizeMonth(
      [rec('a', '2026-11-19', 1380, 1500)],
      '2026-11',
      asOf,
    )
    expect(summary.projects.get(P1)).toEqual({
      actualMinutes: 60,
      scheduledMinutes: 60,
    })
  })
})

describe('buildDiaryDays', () => {
  it('日付ごとに開始の早い順で並べ、合計を出す', () => {
    const days = buildDiaryDays(
      [
        rec('late', '2026-11-18', 780, 840),
        rec('early', '2026-11-18', 540, 600),
      ],
      ['2026-11-17', '2026-11-18'],
    )
    expect(days[0]).toMatchObject({ date: '2026-11-17', totalMinutes: 0 })
    expect(days[0]?.entries).toEqual([])
    expect(days[1]?.entries.map((e) => e.record.id)).toEqual(['early', 'late'])
    expect(days[1]?.totalMinutes).toBe(120)
  })

  it('日をまたぐ枠は両方の日に出し、それぞれの日の分だけを数える', () => {
    const days = buildDiaryDays(
      [rec('night', '2026-11-18', 1320, 1560)],
      ['2026-11-18', '2026-11-19'],
    )
    expect(days[0]?.entries[0]?.slice).toMatchObject({
      startMinute: 1320,
      endMinute: 1440,
      continuesToNextDay: true,
    })
    expect(days[1]?.entries[0]?.slice).toMatchObject({
      startMinute: 0,
      endMinute: 120,
      continuesFromPrevDay: true,
    })
    expect(days.map((d) => d.totalMinutes)).toEqual([120, 120])
  })
})

describe('buildDiaryRows', () => {
  // 2026-11-13（金）〜 11-20（金）。今日は 11-20
  const days = [
    '2026-11-13',
    '2026-11-14',
    '2026-11-15',
    '2026-11-16',
    '2026-11-17',
    '2026-11-18',
    '2026-11-19',
    '2026-11-20',
  ]

  it('記録の無い過ぎた平日は、土日をはさんでも1行にまとめる', () => {
    const rows = buildDiaryRows(
      [rec('a', '2026-11-18', 540, 600)],
      days,
      '2026-11-20',
    )
    expect(rows.map((r) => r.kind)).toEqual(['gap', 'day', 'gap'])
    expect(rows[0]).toEqual({
      kind: 'gap',
      from: '2026-11-13',
      to: '2026-11-17',
      count: 3,
    })
    expect(rows[2]).toEqual({
      kind: 'gap',
      from: '2026-11-19',
      to: '2026-11-19',
      count: 1,
    })
  })

  it('反証: 土日に記録があれば、その日で並びを区切る', () => {
    const rows = buildDiaryRows(
      [rec('a', '2026-11-14', 540, 600)],
      days,
      '2026-11-20',
    )
    expect(
      rows.map((r) => (r.kind === 'gap' ? `${r.from}..${r.to}` : r.day.date)),
    ).toEqual([
      '2026-11-13..2026-11-13',
      '2026-11-14',
      '2026-11-16..2026-11-19',
    ])
  })

  it('反証: 今日とこれからの日は、記録が無ければ出さない（あれば出す）', () => {
    expect(
      buildDiaryRows([], ['2026-11-20', '2026-11-23'], '2026-11-20'),
    ).toEqual([])
    const rows = buildDiaryRows(
      [rec('a', '2026-11-23', 540, 600)],
      ['2026-11-20', '2026-11-23'],
      '2026-11-20',
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]?.kind).toBe('day')
  })
})

describe('isWeekend', () => {
  it('土日だけ真', () => {
    expect(isWeekend('2026-11-28')).toBe(true) // 土
    expect(isWeekend('2026-11-29')).toBe(true) // 日
    expect(isWeekend('2026-11-30')).toBe(false) // 月
  })
})
