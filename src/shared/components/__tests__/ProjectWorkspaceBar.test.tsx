import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/stores'
import {
  isProjectWorkspacePath,
  ProjectWorkspaceBar,
} from '../ProjectWorkspaceBar'

const PROJECT = {
  id: '00000000-0000-4000-8000-0000000000aa',
  code: 'P001',
  name: 'テスト案件',
  confidence: 'A',
}

function renderBar(selectedProjectId: string, path = '/wbs') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ProjectWorkspaceBar
        projects={[PROJECT]}
        selectedProjectId={selectedProjectId}
        onProjectChange={vi.fn()}
      />
    </MemoryRouter>,
  )
}

describe('ProjectWorkspaceBar', () => {
  afterEach(() => {
    useAppStore.setState({ showFinancials: true })
  })

  it('5つのタブを業務の流れ順に並べ、現在の画面を示す', () => {
    renderBar(PROJECT.id)
    const links = screen.getAllByRole('link')
    expect(links.map((l) => l.textContent)).toEqual([
      'サマリー',
      '見積',
      'WBS',
      'スケジュール',
      'アサイン',
    ])
    expect(screen.getByRole('link', { name: 'WBS' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('タブのリンクは選択中のプロジェクトを引き継ぐ', () => {
    renderBar(PROJECT.id)
    expect(screen.getByRole('link', { name: 'アサイン' })).toHaveAttribute(
      'href',
      `/assignment?projectId=${PROJECT.id}`,
    )
  })

  it('未選択のときはクエリを付けない', () => {
    renderBar('')
    expect(screen.getByRole('link', { name: 'スケジュール' })).toHaveAttribute(
      'href',
      '/schedule',
    )
    expect(
      screen.getByRole('combobox', { name: 'プロジェクトを選択してください' }),
    ).toBeInTheDocument()
  })

  it('反証: 金額を見られないときは見積タブを出さない', () => {
    useAppStore.setState({ showFinancials: false })
    renderBar(PROJECT.id)
    expect(screen.queryByRole('link', { name: '見積' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'WBS' })).toBeInTheDocument()
  })
})

describe('isProjectWorkspacePath', () => {
  it('5画面と案件別の設定画面をワークスペース配下とみなす', () => {
    for (const path of [
      '/project-summary',
      '/estimates',
      '/wbs',
      '/schedule',
      '/assignment',
      '/wbs-settings/abc',
      '/schedule-settings/abc',
    ]) {
      expect(isProjectWorkspacePath(path)).toBe(true)
    }
  })

  it('反証: 一覧や前方一致するだけの別画面は含めない', () => {
    for (const path of ['/projects', '/portfolio', '/wbs-templates', '/']) {
      expect(isProjectWorkspacePath(path)).toBe(false)
    }
  })
})
