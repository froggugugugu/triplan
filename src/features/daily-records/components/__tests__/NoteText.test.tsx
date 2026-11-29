import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { NoteText } from '../NoteText'

describe('NoteText（メモの表示）', () => {
  it('http/https の URL だけをリンクにし、別タブ・参照元を渡さない設定で開く', () => {
    render(<NoteText note="資料 https://example.com/spec を読む" />)
    const link = screen.getByRole('link', { name: 'https://example.com/spec' })
    expect(link).toHaveAttribute('href', 'https://example.com/spec')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByText(/資料/)).toBeInTheDocument()
  })

  it('反証: HTML は解釈せず文字として出す（img や script の要素を作らない）', () => {
    const { container } = render(
      <NoteText
        note={'<img src=x onerror="alert(1)"><script>alert(2)</script>'}
      />,
    )
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('script')).toBeNull()
    expect(container.textContent).toContain('<img src=x onerror="alert(1)">')
  })

  it('反証: javascript: などはリンクにしない', () => {
    render(<NoteText note="javascript:alert(1) と data:text/html,x" />)
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('改行を保つ', () => {
    const { container } = render(<NoteText note={'1行目\n2行目'} />)
    expect(container.querySelector('p')).toHaveClass('whitespace-pre-wrap')
    expect(container.textContent).toBe('1行目\n2行目')
  })
})
