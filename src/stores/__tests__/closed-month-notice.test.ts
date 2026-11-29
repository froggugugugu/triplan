import { describe, expect, it, vi } from 'vitest'

const toastMock = vi.fn()
vi.mock('@/shared/hooks/use-toast', () => ({ toast: toastMock }))

const { notifyClosedMonth } = await import('../closed-month-notice')

describe('notifyClosedMonth（締め済み月の変更拒否トースト）', () => {
  it('アサインと日次の作業記録で共通の文言・destructive で通知する', () => {
    notifyClosedMonth('2026-10')
    expect(toastMock).toHaveBeenCalledWith({
      title: '2026-10は締め済みのため変更できません',
      description: '修正が必要な場合は月次実績画面で締めを解除してください',
      variant: 'destructive',
    })
  })
})
