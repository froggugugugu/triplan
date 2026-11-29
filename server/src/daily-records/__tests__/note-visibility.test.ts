import { describe, expect, it } from 'vitest'
import type { DailyRecordRow } from '../../db/schema.js'
import {
  canReadNote,
  canWriteNote,
  REDACTED_NOTE,
  redactChangesForAudit,
  redactRowForAudit,
  toViewerRecord,
} from '../note-visibility.js'

const OWNER_MEMBER = '00000000-0000-4000-8000-0000000000a1'
const OTHER_MEMBER = '00000000-0000-4000-8000-0000000000b1'
const OWNER_USER = '00000000-0000-4000-8000-0000000000a2'
const PROXY_USER = '00000000-0000-4000-8000-0000000000c2'
const ADMIN_USER = '00000000-0000-4000-8000-0000000000d2'

const owner = { userId: OWNER_USER, memberId: OWNER_MEMBER }
const proxy = { userId: PROXY_USER, memberId: OTHER_MEMBER }
const admin = { userId: ADMIN_USER, memberId: null }

function row(overrides: Partial<DailyRecordRow> = {}): DailyRecordRow {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    memberId: OWNER_MEMBER,
    projectId: null,
    workDate: '2026-11-10',
    startMinute: 540,
    endMinute: 600,
    note: '本人の日記',
    noteAuthorUserId: OWNER_USER,
    enteredByUserId: OWNER_USER,
    enteredByName: '本人',
    enteredAsProxy: false,
    createdAt: new Date('2026-11-10T00:00:00.000Z'),
    updatedAt: new Date('2026-11-10T01:00:00.000Z'),
    ...overrides,
  }
}

describe('canReadNote（メモを読めるか）', () => {
  it('本人は誰が書いたメモでも読める', () => {
    expect(canReadNote(row(), owner)).toBe(true)
    expect(canReadNote(row({ noteAuthorUserId: PROXY_USER }), owner)).toBe(true)
  })

  it('代理入力者は自分が書いたメモだけ読める', () => {
    expect(canReadNote(row({ noteAuthorUserId: PROXY_USER }), proxy)).toBe(true)
  })

  it('反証: 本人が書き換えた後は、先に書いた代理入力者も読めない', () => {
    expect(canReadNote(row({ noteAuthorUserId: OWNER_USER }), proxy)).toBe(
      false,
    )
  })

  it('反証: 管理者（担当者に未紐づけ）は読めない', () => {
    expect(canReadNote(row(), admin)).toBe(false)
  })

  it('反証: 書いた人が記録されていないメモは、未紐づけの利用者に読ませない（null同士を一致させない）', () => {
    const anonymous = row({ noteAuthorUserId: null })
    expect(canReadNote(anonymous, admin)).toBe(false)
    expect(canReadNote(anonymous, proxy)).toBe(false)
  })
})

describe('canWriteNote（メモを書き換えてよいか）', () => {
  it('本人は常に書ける', () => {
    expect(canWriteNote(row({ noteAuthorUserId: PROXY_USER }), owner)).toBe(
      true,
    )
  })

  it('代理入力者は、メモが空か自分が書いたメモなら書ける', () => {
    expect(canWriteNote(row({ note: null }), proxy)).toBe(true)
    expect(canWriteNote(row({ note: '' }), proxy)).toBe(true)
    expect(canWriteNote(row({ noteAuthorUserId: PROXY_USER }), proxy)).toBe(
      true,
    )
  })

  it('反証: 代理入力者は、本人が書いた空でないメモを書き換えられない', () => {
    expect(canWriteNote(row(), proxy)).toBe(false)
    expect(canWriteNote(row(), admin)).toBe(false)
  })
})

describe('toViewerRecord（応答の列秘匿）', () => {
  it('読める人にはメモが入り、内部の列は出さない', () => {
    const record = toViewerRecord(row(), owner)
    expect(record.note).toBe('本人の日記')
    expect(record.canReadNote).toBe(true)
    expect(record).not.toHaveProperty('noteAuthorUserId')
    expect(record).not.toHaveProperty('enteredByUserId')
    expect(record.updatedAt).toBe('2026-11-10T01:00:00.000Z')
  })

  it('反証: 読めない人にはnoteキー自体が無い（応答の文字列にも本文が現れない）', () => {
    const record = toViewerRecord(row(), admin)
    expect(record.canReadNote).toBe(false)
    expect(Object.hasOwn(record, 'note')).toBe(false)
    expect(JSON.stringify(record)).not.toContain('本人の日記')
  })

  it('反証: 読めない人には、空のメモと伏せたメモが同じ形に見える（メモの有無を漏らさない）', () => {
    const hidden = toViewerRecord(row(), admin)
    const empty = toViewerRecord(row({ note: null }), admin)
    expect(Object.keys(hidden).sort()).toEqual(Object.keys(empty).sort())
    expect(hidden.canReadNote).toBe(empty.canReadNote)
  })

  it('読める人でも、空のメモはnoteキーを持たない', () => {
    expect(
      Object.hasOwn(toViewerRecord(row({ note: null }), owner), 'note'),
    ).toBe(false)
  })
})

describe('監査証跡の伏せ字', () => {
  it('行の写しのメモを伏せ、書いた人は残す', () => {
    const redacted = redactRowForAudit({ ...row() })
    expect(redacted.note).toBe(REDACTED_NOTE)
    expect(REDACTED_NOTE).toBe('[非表示]')
    expect(redacted.noteAuthorUserId).toBe(OWNER_USER)
    expect(JSON.stringify(redacted)).not.toContain('本人の日記')
  })

  it('反証: メモが空の行も同じ文字列にする（有無を漏らさない）', () => {
    expect(redactRowForAudit({ ...row({ note: null }) }).note).toBe(
      REDACTED_NOTE,
    )
  })

  it('差分のメモは前後とも伏せ、他のフィールドはそのまま', () => {
    const changes = redactChangesForAudit({
      note: { before: '前の文章', after: '後の文章' },
      endMinute: { before: 600, after: 660 },
    })
    expect(changes.note).toEqual({
      before: REDACTED_NOTE,
      after: REDACTED_NOTE,
    })
    expect(changes.endMinute).toEqual({ before: 600, after: 660 })
    expect(JSON.stringify(changes)).not.toContain('文章')
  })

  it('メモを含まない差分には note を足さない', () => {
    const changes = redactChangesForAudit({
      endMinute: { before: 600, after: 660 },
    })
    expect(Object.hasOwn(changes, 'note')).toBe(false)
  })
})
