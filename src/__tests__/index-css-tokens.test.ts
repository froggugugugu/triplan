import { describe, expect, it } from 'vitest'
// CSS の本文を文字列で読む（Vite の ?raw）。shared/utils の外に置くのは、
// サーバーの tsc -b が ../src/shared/utils を型検査し、Vite の型を持たないため
import css from '@/index.css?raw'
import { getContrastRatio } from '@/shared/utils/color-contrast'

/**
 * 日次の作業記録の案件色トークン（`--color-record-1`〜`6`）。
 * src/index.css の4箇所（@theme・prefers-color-scheme: dark・:root.dark・:root.light）すべてに
 * 定義され、その箇所の文字色（`--color-foreground`）とのコントラストが AA（4.5:1）以上であること
 */
describe('案件色トークン（--color-record-1〜6）', () => {
  /** 開始位置以降で最初の `{` から対応する `}` までのブロック本文 */
  function blockAfter(start: number): string {
    const open = css.indexOf('{', start)
    let depth = 0
    for (let i = open; i < css.length; i++) {
      if (css[i] === '{') depth++
      if (css[i] === '}') depth--
      if (depth === 0) return css.slice(open + 1, i)
    }
    throw new Error('ブロックが閉じていない')
  }

  /** トークンを定義している4箇所（:root.dark はトークン上書き側のブロック） */
  const sections = {
    '@theme': blockAfter(css.indexOf('@theme {')),
    'prefers-color-scheme: dark': blockAfter(
      css.indexOf('@media (prefers-color-scheme: dark) {'),
    ),
    ':root.dark': blockAfter(css.indexOf(':root.dark {\n  --color-background')),
    ':root.light': blockAfter(css.indexOf(':root.light {')),
  }

  function token(block: string, name: string): string | null {
    const m = block.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{3,6})\\s*;`))
    return m?.[1] ?? null
  }

  for (const [label, block] of Object.entries(sections)) {
    it(`${label}: 6色すべてが定義され、文字色とのコントラストが4.5以上`, () => {
      const foreground = token(block, '--color-foreground')
      expect(foreground, `${label} の --color-foreground`).not.toBeNull()
      for (let n = 1; n <= 6; n++) {
        const bg = token(block, `--color-record-${n}`)
        expect(bg, `${label} の --color-record-${n}`).not.toBeNull()
        expect(
          getContrastRatio(bg as string, foreground as string),
          `${label} --color-record-${n}`,
        ).toBeGreaterThanOrEqual(4.5)
      }
    })
  }
})
