import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ProjectPalette } from '../ProjectPalette'
import { PROJECT_DRAG_TYPE } from '../TimelineGrid'

const PROJECT = '00000000-0000-4000-8000-0000000000b1'

function setup(disabled = false) {
  const onPick = vi.fn()
  render(
    <ProjectPalette
      projects={[
        { id: PROJECT, label: 'P001 案件', colorClass: 'bg-record-1' },
      ]}
      otherProjects={[]}
      unclassifiedColorClass="bg-muted"
      disabled={disabled}
      onPick={onPick}
    />,
  )
  return { onPick }
}

describe('ProjectPalette（案件の札）', () => {
  it('アサインのある案件と「未分類」を札として並べる', () => {
    setup()
    const palette = screen.getByRole('region', { name: '案件のパレット' })
    expect(palette).toBeVisible()
    expect(screen.getByRole('button', { name: /P001 案件/ })).toBeVisible()
    expect(screen.getByRole('button', { name: /未分類/ })).toBeVisible()
  })

  it('札はボタンでもある（クリック・Enter で作成を始める。未分類は null）', () => {
    const { onPick } = setup()
    fireEvent.click(screen.getByRole('button', { name: /P001 案件/ }))
    expect(onPick).toHaveBeenLastCalledWith(PROJECT)
    fireEvent.click(screen.getByRole('button', { name: /未分類/ }))
    expect(onPick).toHaveBeenLastCalledWith(null)
  })

  it('ドラッグを始めると、案件idを時間軸が受け取れる種類で渡す（未分類は空文字）', () => {
    setup()
    const setData = vi.fn()
    const dataTransfer = { setData, effectAllowed: '' }
    fireEvent.dragStart(screen.getByRole('button', { name: /P001 案件/ }), {
      dataTransfer,
    })
    expect(setData).toHaveBeenLastCalledWith(PROJECT_DRAG_TYPE, PROJECT)
    fireEvent.dragStart(screen.getByRole('button', { name: /未分類/ }), {
      dataTransfer,
    })
    expect(setData).toHaveBeenLastCalledWith(PROJECT_DRAG_TYPE, '')
  })

  it('反証: 無効のときは押せず、ドラッグもできない', () => {
    const { onPick } = setup(true)
    const chip = screen.getByRole('button', { name: /P001 案件/ })
    expect(chip).toBeDisabled()
    expect(chip).toHaveAttribute('draggable', 'false')
    fireEvent.click(chip)
    expect(onPick).not.toHaveBeenCalled()
  })
})
