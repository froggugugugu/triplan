import { describe, expect, it } from 'vitest'
import {
  addDays,
  dayStartAbsolute,
  defaultNewRange,
  formatDayLabel,
  formatDuration,
  formatMinute,
  isDateOnly,
  listDays,
  startOfWeek,
  toRecordSpan,
} from '../record-time'

describe('日付の計算', () => {
  it('日数の加減は月・年をまたぐ', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })

  it('週の始まりは月曜日（日曜日は前の月曜日へ戻る）', () => {
    expect(startOfWeek('2026-11-10')).toBe('2026-11-09') // 火
    expect(startOfWeek('2026-11-09')).toBe('2026-11-09') // 月
    expect(startOfWeek('2026-11-15')).toBe('2026-11-09') // 日
  })

  it('日付の並びと見出し', () => {
    expect(listDays('2026-11-29', 3)).toEqual([
      '2026-11-29',
      '2026-11-30',
      '2026-12-01',
    ])
    expect(formatDayLabel('2026-11-10')).toBe('11/10（火）')
  })

  it('反証: 暦に無い日付・形式の違う文字列は日付として扱わない', () => {
    expect(isDateOnly('2026-11-10')).toBe(true)
    expect(isDateOnly('2026-02-30')).toBe(false)
    expect(isDateOnly('2026-1-5')).toBe(false)
    expect(isDateOnly(null)).toBe(false)
    expect(isDateOnly('')).toBe(false)
  })
})

describe('時刻と長さの表示', () => {
  it('分を時刻へ。翌日以降は印を付け、終了の24時は 24:00 と書く', () => {
    expect(formatMinute(540)).toBe('9:00')
    expect(formatMinute(0)).toBe('0:00')
    expect(formatMinute(1425)).toBe('23:45')
    expect(formatMinute(1440)).toBe('翌0:00')
    expect(formatMinute(1440, { asEnd: true })).toBe('24:00')
    expect(formatMinute(1560, { asEnd: true })).toBe('翌2:00')
    expect(formatMinute(2 * 1440 + 30)).toBe('2日後0:30')
  })

  it('長さ', () => {
    expect(formatDuration(45)).toBe('45分')
    expect(formatDuration(60)).toBe('1時間')
    expect(formatDuration(90)).toBe('1時間30分')
  })
})

describe('絶対軸と枠の行き来', () => {
  it('絶対軸の区間を開始日＋分へ戻す（日をまたぐ枠は終了が1440を超える）', () => {
    const day = dayStartAbsolute('2026-11-10')
    expect(toRecordSpan({ start: day + 540, end: day + 600 })).toEqual({
      workDate: '2026-11-10',
      startMinute: 540,
      endMinute: 600,
    })
    expect(toRecordSpan({ start: day + 1320, end: day + 1560 })).toEqual({
      workDate: '2026-11-10',
      startMinute: 1320,
      endMinute: 1560,
    })
    // 翌日の0時ちょうどから始まる枠は、翌日の枠
    expect(toRecordSpan({ start: day + 1440, end: day + 1500 })).toEqual({
      workDate: '2026-11-11',
      startMinute: 0,
      endMinute: 60,
    })
  })
})

describe('defaultNewRange（新しい枠の既定の時間帯）', () => {
  const day = dayStartAbsolute('2026-11-10')

  it('枠が無い日は 9:00 から1時間', () => {
    expect(defaultNewRange('2026-11-10', [])).toEqual({
      start: day + 540,
      end: day + 600,
    })
  })

  it('その日の最後の枠の終わりから1時間', () => {
    expect(
      defaultNewRange('2026-11-10', [
        { start: day + 540, end: day + 600 },
        { start: day + 600, end: day + 720 },
      ]),
    ).toEqual({ start: day + 720, end: day + 780 })
  })

  it('反証: 次の枠に当たるなら手前で縮め、既存の枠とは重ねない', () => {
    // 9:00-10:00 と 10:30-11:00。最後の枠の終わり（11:00）から置く
    expect(
      defaultNewRange('2026-11-10', [
        { start: day + 540, end: day + 600 },
        { start: day + 630, end: day + 660 },
      ]),
    ).toEqual({ start: day + 660, end: day + 720 })
    // 23:30 まで埋まっている → 23:30-24:00 に縮む
    expect(
      defaultNewRange('2026-11-10', [{ start: day + 600, end: day + 1410 }]),
    ).toEqual({ start: day + 1410, end: day + 1440 })
  })

  it('反証: 既定の位置が埋まっていれば、その日の最初の空きへ置く。空きが無ければ null', () => {
    // 9:00 から24時まで埋まっている → 0:00 から
    expect(
      defaultNewRange('2026-11-10', [{ start: day + 540, end: day + 1440 }]),
    ).toEqual({ start: day, end: day + 60 })
    // 10:00 から24時まで埋まっていても、9:00 が空いていれば 9:00 から
    expect(
      defaultNewRange('2026-11-10', [{ start: day + 600, end: day + 1440 }]),
    ).toEqual({ start: day + 540, end: day + 600 })
    expect(
      defaultNewRange('2026-11-10', [{ start: day, end: day + 1440 }]),
    ).toBeNull()
  })

  it('前日から続く枠の終わりも、その日の「最後の枠の終わり」に数える', () => {
    // 前日 22:00 〜 当日 2:00
    expect(
      defaultNewRange('2026-11-10', [{ start: day - 120, end: day + 120 }]),
    ).toEqual({ start: day + 120, end: day + 180 })
  })
})
