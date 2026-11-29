/**
 * メモ本文を「テキスト」と「リンク」の区間に切る（ARCH §9.3・NFR-004）。
 *
 * 表示側（NoteText）は区間を React の子として並べ、`dangerouslySetInnerHTML` を使わない。
 * リンクにするのは `new URL()` で解釈でき、プロトコルが http: / https: のものだけ。
 * 日本語の文中に URL を書いたとき直後の文字まで取り込まないよう、URL の文字は ASCII に限る
 * （ARCH の `[^\s<>"']` より狭い。`<`・`>`・引用符は同じく含めない）。
 */

export type NoteSegment =
  | { type: 'text'; text: string }
  | { type: 'link'; text: string; href: string }

const URL_PATTERN = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&()*+,;=%]+/gi

/** URL の末尾に付きやすい句読点（文の区切りとして URL から外す） */
const TRAILING_PUNCTUATION = new Set(['.', ',', ';', ':', '!', '?'])

function count(text: string, ch: string): number {
  let n = 0
  for (const c of text) if (c === ch) n++
  return n
}

/** 末尾の句読点と、対になっていない閉じ括弧を外す */
function trimTrailing(url: string): string {
  let result = url
  for (;;) {
    const last = result.at(-1)
    if (last === undefined) return result
    if (TRAILING_PUNCTUATION.has(last)) {
      result = result.slice(0, -1)
    } else if (last === ')' && count(result, ')') > count(result, '(')) {
      result = result.slice(0, -1)
    } else if (last === ']' && count(result, ']') > count(result, '[')) {
      result = result.slice(0, -1)
    } else {
      return result
    }
  }
}

function toSafeHref(candidate: string): string | null {
  try {
    const url = new URL(candidate)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (!url.hostname) return null
    return url.href
  } catch {
    return null
  }
}

export function splitNoteLinks(note: string): NoteSegment[] {
  const segments: NoteSegment[] = []
  let textStart = 0
  const pushText = (end: number) => {
    if (end > textStart) {
      const text = note.slice(textStart, end)
      const prev = segments.at(-1)
      if (prev?.type === 'text') prev.text += text
      else segments.push({ type: 'text', text })
    }
  }
  for (const match of note.matchAll(URL_PATTERN)) {
    const start = match.index
    const text = trimTrailing(match[0])
    const href = toSafeHref(text)
    if (!href) continue
    pushText(start)
    segments.push({ type: 'link', text, href })
    textStart = start + text.length
  }
  pushText(note.length)
  return segments
}
