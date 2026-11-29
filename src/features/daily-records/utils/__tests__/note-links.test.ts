import { describe, expect, it } from 'vitest'
import { splitNoteLinks } from '../note-links'

describe('splitNoteLinks', () => {
  it('リンクの無いメモは1つのテキスト区間', () => {
    expect(splitNoteLinks('打ち合わせ\n資料作成')).toEqual([
      { type: 'text', text: '打ち合わせ\n資料作成' },
    ])
  })

  it('空文字は空配列', () => {
    expect(splitNoteLinks('')).toEqual([])
  })

  it('クエリ付きの URL が1区間になる', () => {
    expect(splitNoteLinks('参照 https://a.example/b?c=1 を確認')).toEqual([
      { type: 'text', text: '参照 ' },
      {
        type: 'link',
        text: 'https://a.example/b?c=1',
        href: 'https://a.example/b?c=1',
      },
      { type: 'text', text: ' を確認' },
    ])
  })

  it('複数の URL と http も拾う', () => {
    const got = splitNoteLinks('http://x.example と https://y.example/')
    expect(got.filter((s) => s.type === 'link').map((s) => s.text)).toEqual([
      'http://x.example',
      'https://y.example/',
    ])
  })

  it.each([
    ['https://a.example/b。', 'https://a.example/b', '。'],
    ['https://a.example/b、次', 'https://a.example/b', '、次'],
    ['https://a.example/b.', 'https://a.example/b', '.'],
    ['https://a.example/b,', 'https://a.example/b', ','],
    ['(https://a.example/b)', 'https://a.example/b', ')'],
    ['https://a.example/bです', 'https://a.example/b', 'です'],
  ])(
    'URL 直後の句読点・括弧・日本語はリンクに含めない: %s',
    (note, url, after) => {
      const got = splitNoteLinks(note)
      const link = got.find((s) => s.type === 'link')
      expect(link?.text).toBe(url)
      expect(got.at(-1)).toEqual({ type: 'text', text: after })
    },
  )

  it('URL 内の対になった括弧は残す', () => {
    const got = splitNoteLinks('https://w.example/wiki/A_(b)')
    expect(got).toEqual([
      {
        type: 'link',
        text: 'https://w.example/wiki/A_(b)',
        href: 'https://w.example/wiki/A_(b)',
      },
    ])
  })

  it.each([
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    '<script>alert(1)</script>',
    'ftp://files.example/x',
    'JAVASCRIPT:alert(1)',
  ])('危険・対象外のスキームはリンクにならない: %s', (note) => {
    const got = splitNoteLinks(note)
    expect(got.every((s) => s.type === 'text')).toBe(true)
    expect(got.map((s) => s.text).join('')).toBe(note)
  })

  it('URL に続く <script> はリンクに含めない', () => {
    const got = splitNoteLinks('https://a.example/<script>x</script>')
    expect(got[0]).toEqual({
      type: 'link',
      text: 'https://a.example/',
      href: 'https://a.example/',
    })
    expect(got.map((s) => s.text).join('')).toBe(
      'https://a.example/<script>x</script>',
    )
  })

  it('ホストの無い https:// はリンクにしない', () => {
    expect(splitNoteLinks('https://').every((s) => s.type === 'text')).toBe(
      true,
    )
  })

  it('区間を連結すると元のメモに戻る', () => {
    const note = '朝会 https://a.example/x?y=1&z=2#h 。\n夕方 http://b.example'
    expect(
      splitNoteLinks(note)
        .map((s) => s.text)
        .join(''),
    ).toBe(note)
  })
})
