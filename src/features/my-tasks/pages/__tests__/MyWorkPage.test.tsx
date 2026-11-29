import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MyWorkPage } from '../MyWorkPage'

/**
 * マイワークの入口「自分のアサイン」。
 * 担当者本人が自分の配分を案件別・月別に一目で掴む画面。協力会社（partner）にも
 * 開けるため、**金額を一切出さない**ことが要件。
 */

// biome-ignore lint/suspicious/noExplicitAny: テストのモック設定で型推論が複雑なため
let mockCurrentUser: any = null
// biome-ignore lint/suspicious/noExplicitAny: テストのモック設定で型推論が複雑なため
let mockProjects: any[] = []
// biome-ignore lint/suspicious/noExplicitAny: テストのモック設定で型推論が複雑なため
let mockAssignments: any[] = []
// biome-ignore lint/suspicious/noExplicitAny: テストのモック設定で型推論が複雑なため
let mockMembers: any[] = []

vi.mock('@/stores', () => ({
  // biome-ignore lint/suspicious/noExplicitAny: テストのモック設定
  useAuthStore: (selector: any) => selector({ currentUser: mockCurrentUser }),
  // biome-ignore lint/suspicious/noExplicitAny: テストのモック設定
  useAppStore: (selector: any) =>
    selector({
      fiscalYear: 2026,
      fiscalYearStartMonth: 4,
      showFinancials: true,
    }),
  // biome-ignore lint/suspicious/noExplicitAny: テストのモック設定
  useProjectsStore: (selector: any) =>
    selector({ projects: mockProjects, loadProjects: vi.fn() }),
  // biome-ignore lint/suspicious/noExplicitAny: テストのモック設定
  useAssignmentStore: (selector: any) =>
    selector({ assignments: mockAssignments, loadAssignments: vi.fn() }),
  // biome-ignore lint/suspicious/noExplicitAny: テストのモック設定
  useMembersStore: (selector: any) =>
    selector({ members: mockMembers, loadMembers: vi.fn() }),
}))

const ME = '00000000-0000-4000-8000-0000000000a1'

function setup(overrides?: { capacityRatio?: number }) {
  mockCurrentUser = {
    id: 'u1',
    email: 'me@example.com',
    name: '私',
    role: 'partner',
    memberId: ME,
  }
  mockMembers = [
    { id: ME, name: '私', capacityRatio: overrides?.capacityRatio },
  ]
  mockProjects = [
    { id: 'a', code: 'P100', name: '会員基盤', parentId: null, level: 0 },
    { id: 'a1', code: 'P100-01', name: '画面設計', parentId: 'a', level: 1 },
    { id: 'b', code: 'P200', name: '決済刷新', parentId: null, level: 0 },
    { id: 'b1', code: 'P200-01', name: 'API実装', parentId: 'b', level: 1 },
  ]
  mockAssignments = [
    {
      taskId: 'a1',
      memberId: ME,
      monthlyValues: { '2026-11': 0.6, '2026-12': 0.8 },
      // 単価・金額らしき値が混ざっていても画面に出ないこと
      unitPrice: 987654,
    },
    {
      taskId: 'b1',
      memberId: ME,
      monthlyValues: { '2026-11': 0.3, '2026-12': 0.4 },
    },
    {
      taskId: 'b1',
      memberId: 'someone-else',
      monthlyValues: { '2026-11': 0.9 },
    },
  ]
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/my-work']}>
      <MyWorkPage />
    </MemoryRouter>,
  )
}

describe('MyWorkPage', () => {
  beforeEach(() => {
    // 「今月」を2026年11月に固定する（タイマーは偽装しない）
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-15T09:00:00'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('今月の配分を案件別に示し、合計・上限・空きが一目でわかる', () => {
    setup()
    renderPage()
    expect(screen.getByText('今月（11月）')).toBeInTheDocument()
    expect(screen.getByText('0.90 / 上限 1.00 人月')).toBeInTheDocument()
    const free = screen.getByText('空き').closest('li') as HTMLElement
    expect(within(free).getByText('0.10')).toBeInTheDocument()
  })

  it('月別の表は案件×月で、合計の大きい順に並び、名前からサマリーへ掘り下げられる', () => {
    setup()
    renderPage()
    const table = screen.getByRole('table')
    const rows = within(table).getAllByRole('row')
    // 見出し行・会員基盤(1.40)・決済刷新(0.70)・月合計
    expect(rows[1]).toHaveTextContent('P100会員基盤')
    expect(rows[1]).toHaveTextContent('1.40')
    expect(rows[2]).toHaveTextContent('P200決済刷新')
    expect(
      within(table).getByRole('link', { name: /会員基盤/ }),
    ).toHaveAttribute('href', '/project-summary?projectId=a')
  })

  it('上限を超える月は、色だけでなく「超過」の文字でも示す', () => {
    setup()
    renderPage()
    const footer = within(screen.getByRole('table')).getByRole('row', {
      name: /月合計/,
    })
    // 12月は0.8+0.4=1.20で超過、11月は0.90で超過ではない
    expect(within(footer).getByText('超過')).toBeInTheDocument()
    expect(within(footer).getAllByText('超過')).toHaveLength(1)
  })

  it('反証: 稼働上限が1.00未満の人は、その上限で超過を判定する', () => {
    setup({ capacityRatio: 0.8 })
    renderPage()
    expect(
      screen.getByText('0.90 / 上限 0.80 人月（超過）'),
    ).toBeInTheDocument()
  })

  it('反証: 他人の配分・金額らしき値は画面に出ない', () => {
    setup()
    renderPage()
    const text = document.body.textContent ?? ''
    expect(text).not.toContain('987654')
    expect(text).not.toMatch(/万円|単価|金額/)
    // 他人の0.9を足していれば11月は1.80になる
    expect(text).not.toContain('1.80')
  })

  it('担当者が未紐づけなら、案内だけを出して表は出さない', () => {
    setup()
    mockCurrentUser = { ...mockCurrentUser, memberId: null }
    renderPage()
    expect(
      screen.getByText(/担当者が紐づいていないため、アサインを表示できません/),
    ).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('マイワークのタブで担当タスクへ移れる', () => {
    setup()
    renderPage()
    const tabs = screen.getByRole('navigation', { name: 'マイワークの画面' })
    expect(
      within(tabs).getByRole('link', { name: 'アサイン' }),
    ).toHaveAttribute('aria-current', 'page')
    expect(
      within(tabs).getByRole('link', { name: '担当タスク' }),
    ).toHaveAttribute('href', '/my-tasks')
  })
})
