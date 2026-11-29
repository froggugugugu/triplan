import { describe, expect, it } from 'vitest'
import {
  assignOverlapColumns,
  layoutDayColumn,
  minuteToPx,
  PX_PER_MINUTE,
  pxToSnappedMinute,
  sliceRecordForDay,
} from '../timeline-layout'

describe('minuteToPx / pxToSnappedMinute', () => {
  it('既定は 1px/分（1時間 60px）', () => {
    expect(PX_PER_MINUTE).toBe(1)
    expect(minuteToPx(90)).toBe(90)
    expect(minuteToPx(90, 2)).toBe(180)
  })

  it.each([
    { px: 0, want: 0 },
    { px: 7, want: 0 },
    { px: 8, want: 15 },
    { px: 22, want: 15 },
    { px: 23, want: 30 },
    { px: -40, want: 0 },
    { px: 2000, want: 1440 },
  ])('$px px → $want 分（15分スナップ・0〜1440 に収める）', ({ px, want }) => {
    expect(pxToSnappedMinute(px)).toBe(want)
  })

  it('倍率と上限を指定できる（週表示で翌日へ伸ばすとき）', () => {
    expect(pxToSnappedMinute(60, 2)).toBe(30)
    expect(pxToSnappedMinute(3000, 1, { max: 2880 })).toBe(2880)
  })
})

describe('sliceRecordForDay', () => {
  const overnight = {
    id: 'r',
    workDate: '2026-11-10',
    startMinute: 1320,
    endMinute: 1560,
  }

  it('開始日の欠片は「翌日へ」が立つ', () => {
    expect(sliceRecordForDay(overnight, '2026-11-10')).toEqual({
      startMinute: 1320,
      endMinute: 1440,
      continuesFromPrevDay: false,
      continuesToNextDay: true,
    })
  })

  it('翌日の欠片は「前日から」が立つ', () => {
    expect(sliceRecordForDay(overnight, '2026-11-11')).toEqual({
      startMinute: 0,
      endMinute: 120,
      continuesFromPrevDay: true,
      continuesToNextDay: false,
    })
  })

  it('3日にまたがる枠の中日は両方立つ', () => {
    const long = { ...overnight, endMinute: 2 * 1440 + 60 }
    expect(sliceRecordForDay(long, '2026-11-11')).toEqual({
      startMinute: 0,
      endMinute: 1440,
      continuesFromPrevDay: true,
      continuesToNextDay: true,
    })
  })

  it('24:00 で終わる枠は翌日に欠片を作らない', () => {
    const r = { ...overnight, startMinute: 1380, endMinute: 1440 }
    expect(sliceRecordForDay(r, '2026-11-11')).toBeNull()
    expect(sliceRecordForDay(r, '2026-11-10')?.continuesToNextDay).toBe(false)
  })

  it('月をまたいでも日付で切り出せる', () => {
    const r = {
      id: 'm',
      workDate: '2026-11-30',
      startMinute: 1380,
      endMinute: 1500,
    }
    expect(sliceRecordForDay(r, '2026-12-01')).toMatchObject({
      startMinute: 0,
      endMinute: 60,
    })
  })

  it('かからない日は null', () => {
    expect(sliceRecordForDay(overnight, '2026-11-09')).toBeNull()
    expect(sliceRecordForDay(overnight, '2026-11-12')).toBeNull()
  })
})

describe('assignOverlapColumns', () => {
  it('重ならない枠はすべて1列', () => {
    const got = assignOverlapColumns([
      { id: 'a', startMinute: 0, endMinute: 60 },
      { id: 'b', startMinute: 60, endMinute: 120 },
    ])
    expect(got.get('a')).toEqual({ column: 0, columnCount: 1 })
    expect(got.get('b')).toEqual({ column: 0, columnCount: 1 })
  })

  it('3枠が同時に重なると3列', () => {
    const got = assignOverlapColumns([
      { id: 'c', startMinute: 30, endMinute: 90 },
      { id: 'a', startMinute: 0, endMinute: 120 },
      { id: 'b', startMinute: 15, endMinute: 60 },
    ])
    expect(got.get('a')).toEqual({ column: 0, columnCount: 3 })
    expect(got.get('b')).toEqual({ column: 1, columnCount: 3 })
    expect(got.get('c')).toEqual({ column: 2, columnCount: 3 })
  })

  it('空いた列に詰め、列数は同時に重なる最大数', () => {
    // a[0,60) b[30,90) c[60,120): a と c は重ならないので c は列0へ。最大同時は2
    const got = assignOverlapColumns([
      { id: 'a', startMinute: 0, endMinute: 60 },
      { id: 'b', startMinute: 30, endMinute: 90 },
      { id: 'c', startMinute: 60, endMinute: 120 },
    ])
    expect(got.get('a')).toEqual({ column: 0, columnCount: 2 })
    expect(got.get('b')).toEqual({ column: 1, columnCount: 2 })
    expect(got.get('c')).toEqual({ column: 0, columnCount: 2 })
  })

  it('重なりの塊ごとに列数が独立する', () => {
    const got = assignOverlapColumns([
      { id: 'a', startMinute: 0, endMinute: 60 },
      { id: 'b', startMinute: 0, endMinute: 60 },
      { id: 'c', startMinute: 600, endMinute: 660 },
    ])
    expect(got.get('c')).toEqual({ column: 0, columnCount: 1 })
    expect(got.get('a')?.columnCount).toBe(2)
  })

  it('入力順に依らない', () => {
    const items = [
      { id: 'a', startMinute: 0, endMinute: 60 },
      { id: 'b', startMinute: 0, endMinute: 60 },
      { id: 'c', startMinute: 30, endMinute: 45 },
    ]
    expect(assignOverlapColumns([...items].reverse())).toEqual(
      assignOverlapColumns(items),
    )
  })
})

describe('layoutDayColumn', () => {
  it('その日の欠片に位置・高さ・列を付ける', () => {
    const got = layoutDayColumn(
      [
        { id: 'a', workDate: '2026-11-10', startMinute: 540, endMinute: 600 },
        { id: 'b', workDate: '2026-11-09', startMinute: 1380, endMinute: 1500 },
        { id: 'z', workDate: '2026-11-12', startMinute: 0, endMinute: 60 },
      ],
      '2026-11-10',
    )
    expect(got.map((f) => f.record.id)).toEqual(['b', 'a'])
    expect(got[0]).toMatchObject({
      top: 0,
      height: 60,
      continuesFromPrevDay: true,
      column: 0,
      columnCount: 1,
    })
    expect(got[1]).toMatchObject({ top: 540, height: 60 })
  })
})
