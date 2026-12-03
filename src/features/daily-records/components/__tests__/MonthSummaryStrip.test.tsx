import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { MonthSummaryStrip } from '../MonthSummaryStrip'

const row = {
  projectId: '11111111-1111-4111-8111-111111111111',
  label: 'P001 基幹刷新',
  colorClass: 'bg-accent',
  actualMinutes: 960,
  scheduledMinutes: 120,
  actualManMonths: 0.1,
  planManMonths: 0.5,
}

const base = {
  monthLabel: '2026年11月',
  rows: [row],
  unclassified: { actualMinutes: 0, actualCount: 0 },
  total: { actualMinutes: 960 },
  totalManMonths: 0.1,
  closed: false,
  onOpenDiary: vi.fn(),
}

describe('MonthSummaryStrip', () => {
  it('その月の案件ごとの実績（時間・人月・計画）と合計を1行で示す', () => {
    render(<MonthSummaryStrip {...base} />)
    const strip = screen.getByRole('region', { name: '2026年11月の集計' })
    const items = within(strip).getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('P001 基幹刷新')
    expect(items[0]).toHaveTextContent('16時間')
    expect(items[0]).toHaveTextContent('（0.10 / 計画 0.50人月）')
    expect(items[1]).toHaveTextContent('合計16時間（0.10人月）')
  })

  it('計画の無い案件は、人月換算だけを出す', () => {
    render(
      <MonthSummaryStrip {...base} rows={[{ ...row, planManMonths: null }]} />,
    )
    const item = screen.getAllByRole('listitem')[0]
    expect(item).toHaveTextContent('（0.10人月）')
    expect(item).not.toHaveTextContent('計画')
  })

  it('未分類の実績があれば、件数と時間と、月次実績に入らないことを知らせる', () => {
    render(
      <MonthSummaryStrip
        {...base}
        unclassified={{ actualMinutes: 90, actualCount: 2 }}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      '未分類 2件（1時間30分）は月次実績に入りません',
    )
  })

  it('反証: 未分類の実績が無ければ、未分類の案内を出さない', () => {
    render(<MonthSummaryStrip {...base} />)
    expect(screen.queryByText(/未分類/)).toBeNull()
  })

  it('記録もアサインも無い月は「まだありません」とだけ出し、締め済みならそう示す', () => {
    render(
      <MonthSummaryStrip
        {...base}
        rows={[]}
        total={{ actualMinutes: 0 }}
        totalManMonths={0}
        closed
      />,
    )
    expect(screen.getByText('まだありません')).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: '2026年11月の実績（締め済み）' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('「日記で見る」を押すと知らせる', async () => {
    const onOpenDiary = vi.fn()
    render(<MonthSummaryStrip {...base} onOpenDiary={onOpenDiary} />)
    await userEvent.click(screen.getByRole('button', { name: '日記で見る' }))
    expect(onOpenDiary).toHaveBeenCalledOnce()
  })

  it('反証: 読み込み中は、途中の数字や「まだありません」を出さず、読み込み中と示す', () => {
    render(
      <MonthSummaryStrip
        {...base}
        rows={[]}
        unclassified={{ actualMinutes: 60, actualCount: 1 }}
        loading
      />,
    )
    expect(screen.getByText('読み込み中…')).toBeInTheDocument()
    expect(screen.queryByText('まだありません')).not.toBeInTheDocument()
    expect(screen.queryByText(/月次実績に入りません/)).not.toBeInTheDocument()
  })
})
