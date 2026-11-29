import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { DailyRecord } from '@/shared/types/daily-record'
import { DiaryView } from '../DiaryView'
import { MonthSummaryCard } from '../MonthSummaryCard'

const P1 = '11111111-1111-4111-8111-111111111111'
const MEMBER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

function rec(overrides: Partial<DailyRecord> & { id: string }): DailyRecord {
  return {
    memberId: MEMBER,
    projectId: P1,
    workDate: '2026-11-18',
    startMinute: 540,
    endMinute: 600,
    enteredByName: null,
    enteredAsProxy: false,
    createdAt: '2026-11-18T00:00:00.000Z',
    updatedAt: '2026-11-18T00:00:00.000Z',
    canReadNote: true,
    ...overrides,
  }
}

// 2026-11-16（月）〜 11-22（日）。今日は 11-20（金）
const DAYS = [
  '2026-11-16',
  '2026-11-17',
  '2026-11-18',
  '2026-11-19',
  '2026-11-20',
  '2026-11-21',
  '2026-11-22',
]

function renderDiary(
  records: DailyRecord[],
  handlers: Partial<{
    onOpenDay: (date: string) => void
    onOpenRecord: (record: DailyRecord) => void
  }> = {},
) {
  return render(
    <DiaryView
      days={DAYS}
      records={records}
      asOf="2026-11-20"
      projectLabel={(id) => (id === null ? '未分類' : 'P001 基幹刷新')}
      projectColorClass={() => 'bg-accent'}
      onOpenDay={handlers.onOpenDay ?? vi.fn()}
      onOpenRecord={handlers.onOpenRecord ?? vi.fn()}
    />,
  )
}

describe('DiaryView', () => {
  it('日付ごとに、時刻・案件・メモを読み下す', () => {
    renderDiary([
      rec({ id: 'r1', note: '設計レビュー https://example.com/doc' }),
      rec({ id: 'r2', startMinute: 780, endMinute: 870, projectId: null }),
    ])
    const day = screen.getByTestId('diary-day-2026-11-18')
    expect(within(day).getByText('9:00〜10:00')).toBeInTheDocument()
    expect(within(day).getByText('13:00〜14:30')).toBeInTheDocument()
    expect(within(day).getByText('P001 基幹刷新')).toBeInTheDocument()
    expect(within(day).getByText('未分類')).toBeInTheDocument()
    expect(within(day).getByText('2時間30分')).toBeInTheDocument()
    expect(
      within(day).getByRole('link', { name: 'https://example.com/doc' }),
    ).toBeInTheDocument()
  })

  it('過ぎた平日に記録が無ければ「記録なし」と出し、続いている分は1行にまとめる', () => {
    renderDiary([rec({ id: 'r1' })])
    // 11/16（月）・11/17（火）は続けて記録なし、11/19（木）は1日だけ
    const gap = screen.getByTestId('diary-gap-2026-11-16')
    expect(gap).toHaveTextContent('11/16（月）〜11/17（火）')
    expect(gap).toHaveTextContent('記録なし（平日2日）')
    expect(screen.queryByTestId('diary-gap-2026-11-17')).toBeNull()
    const single = screen.getByTestId('diary-gap-2026-11-19')
    expect(single).toHaveTextContent('11/19（木）')
    expect(single).not.toHaveTextContent('平日')
  })

  it('記録なしの行を押すと、その最初の日を知らせる', async () => {
    const onOpenDay = vi.fn()
    renderDiary([rec({ id: 'r1' })], { onOpenDay })
    await userEvent.click(
      screen.getByRole('button', {
        name: '11/16（月）〜11/17（火）（最初の日の時間軸を開く）',
      }),
    )
    expect(onOpenDay).toHaveBeenCalledWith('2026-11-16')
  })

  it('反証: 記録の無い今日・これからの日・土日は出さない', () => {
    renderDiary([rec({ id: 'r1' })])
    for (const date of ['2026-11-20', '2026-11-21', '2026-11-22']) {
      expect(screen.queryByTestId(`diary-day-${date}`)).toBeNull()
      expect(screen.queryByTestId(`diary-gap-${date}`)).toBeNull()
    }
    // 11/19（木）で終わる。今日（11/20）へ伸びない
    expect(screen.getByTestId('diary-gap-2026-11-19')).not.toHaveTextContent(
      '〜',
    )
  })

  it('今日以降の枠には「予定」と出し、過ぎた日の枠には出さない', () => {
    renderDiary([
      rec({ id: 'past' }),
      rec({ id: 'future', workDate: '2026-11-21' }),
    ])
    expect(
      within(screen.getByTestId('diary-day-2026-11-21')).getByText('予定'),
    ).toBeInTheDocument()
    expect(
      within(screen.getByTestId('diary-day-2026-11-18')).queryByText('予定'),
    ).toBeNull()
  })

  it('反証: 読めないメモは、本文が届いていても出さない', () => {
    renderDiary([rec({ id: 'r1', canReadNote: false, note: '秘密のメモ' })])
    expect(screen.queryByText('秘密のメモ')).toBeNull()
  })

  it('日をまたぐ枠は両方の日に出す', () => {
    renderDiary([rec({ id: 'night', startMinute: 1320, endMinute: 1560 })])
    expect(
      within(screen.getByTestId('diary-day-2026-11-18')).getByText(
        '22:00〜24:00〜翌日',
      ),
    ).toBeInTheDocument()
    expect(
      within(screen.getByTestId('diary-day-2026-11-19')).getByText(
        '前日〜0:00〜2:00',
      ),
    ).toBeInTheDocument()
  })

  it('日付を押すとその日を、枠を押すとその枠を知らせる', async () => {
    const onOpenDay = vi.fn()
    const onOpenRecord = vi.fn()
    const record = rec({ id: 'r1' })
    renderDiary([record], { onOpenDay, onOpenRecord })
    await userEvent.click(
      screen.getByRole('button', { name: '11/18（水）の時間軸を開く' }),
    )
    expect(onOpenDay).toHaveBeenCalledWith('2026-11-18')
    await userEvent.click(screen.getByRole('button', { name: /9:00〜10:00/ }))
    expect(onOpenRecord).toHaveBeenCalledWith(record)
  })

  it('代理入力の枠には入力者を出す', () => {
    renderDiary([
      rec({ id: 'r1', enteredAsProxy: true, enteredByName: '管理 太郎' }),
    ])
    expect(screen.getByText('代理入力（管理 太郎）')).toBeInTheDocument()
  })

  it('記録も過ぎた平日も無ければ、空の案内を出す', () => {
    render(
      <DiaryView
        days={['2026-11-21', '2026-11-22']}
        records={[]}
        asOf="2026-11-20"
        projectLabel={() => ''}
        projectColorClass={() => ''}
        onOpenDay={vi.fn()}
        onOpenRecord={vi.fn()}
      />,
    )
    expect(
      screen.getByText('この月の記録はまだありません。'),
    ).toBeInTheDocument()
  })
})

describe('MonthSummaryCard', () => {
  const base = {
    monthLabel: '2026年11月',
    unclassified: { actualMinutes: 0, scheduledMinutes: 0, actualCount: 0 },
    total: { actualMinutes: 960, scheduledMinutes: 120 },
    totalManMonths: 0.1,
    recordedDays: 3,
    closed: false,
  }
  const row = {
    projectId: P1,
    label: 'P001 基幹刷新',
    colorClass: 'bg-accent',
    actualMinutes: 960,
    scheduledMinutes: 120,
    actualManMonths: 0.1,
    planManMonths: 0.5,
  }

  it('案件ごとに実績の時間・人月換算・計画・予定を並べる', () => {
    render(<MonthSummaryCard {...base} rows={[row]} />)
    const tr = screen.getByRole('row', { name: /P001 基幹刷新/ })
    expect(within(tr).getByText('16時間')).toBeInTheDocument()
    expect(within(tr).getByText('0.10')).toBeInTheDocument()
    expect(within(tr).getByText('0.50')).toBeInTheDocument()
    expect(within(tr).getByText('2時間')).toBeInTheDocument()
    expect(screen.getByText(/記録のある日: 3日/)).toBeInTheDocument()
  })

  it('計画の無い案件は「計画なし」と出す', () => {
    render(
      <MonthSummaryCard {...base} rows={[{ ...row, planManMonths: null }]} />,
    )
    expect(screen.getByText('計画なし')).toBeInTheDocument()
  })

  it('未分類は別の行で示し、月次実績に入らないことを伝える', () => {
    render(
      <MonthSummaryCard
        {...base}
        rows={[row]}
        unclassified={{
          actualMinutes: 90,
          scheduledMinutes: 0,
          actualCount: 2,
        }}
      />,
    )
    expect(
      screen.getByRole('row', { name: /未分類（月次実績に入りません）/ }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/未分類の実績が2件（1時間30分）あります/),
    ).toBeInTheDocument()
  })

  it('反証: 未分類が無ければ、未分類の行も注意書きも出さない', () => {
    render(<MonthSummaryCard {...base} rows={[row]} />)
    expect(screen.queryByText(/未分類/)).toBeNull()
  })

  it('記録が無い月は案内だけを出し、締め済みならそう示す', () => {
    render(
      <MonthSummaryCard
        {...base}
        rows={[]}
        total={{ actualMinutes: 0, scheduledMinutes: 0 }}
        totalManMonths={0}
        recordedDays={0}
        closed
      />,
    )
    expect(
      screen.getByText('この月の記録はまだありません。'),
    ).toBeInTheDocument()
    expect(screen.getByText(/締め済み/)).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
  })
})
