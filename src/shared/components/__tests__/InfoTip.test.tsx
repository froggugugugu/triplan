import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { InfoTip } from '../InfoTip'

describe('InfoTip', () => {
  it('普段は説明を出さず、アイコンだけを名前付きで置く', () => {
    render(<InfoTip label="補足">長い説明</InfoTip>)
    expect(screen.getByRole('button', { name: '補足' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    expect(screen.queryByText('長い説明')).not.toBeInTheDocument()
  })

  it('押すと説明が開く（ホバーできない環境でも読める）', async () => {
    const user = userEvent.setup()
    render(<InfoTip label="補足">長い説明</InfoTip>)
    const button = screen.getByRole('button', { name: '補足' })
    await user.click(button)
    expect(await screen.findByText('長い説明')).toBeInTheDocument()
    expect(button).toHaveAttribute('aria-expanded', 'true')
  })

  it('反証: ホバーで開いた直後に押しても閉じない', async () => {
    const user = userEvent.setup()
    render(<InfoTip label="補足">長い説明</InfoTip>)
    const button = screen.getByRole('button', { name: '補足' })
    await user.hover(button)
    expect(await screen.findByText('長い説明')).toBeInTheDocument()
    await user.click(button)
    expect(screen.getByText('長い説明')).toBeInTheDocument()
  })

  it('キーボードのフォーカスでも開く', async () => {
    const user = userEvent.setup()
    render(<InfoTip label="補足">長い説明</InfoTip>)
    await user.tab()
    expect(await screen.findByText('長い説明')).toBeInTheDocument()
  })
})
