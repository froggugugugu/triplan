import { describe, expect, it } from 'vitest'
import {
  canPlaceRange,
  clampResize,
  dragRangeFromAnchor,
  findFreeGap,
  fitRangeToGap,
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

const DAY: { start: number; end: number } = { start: 0, end: 1440 }
// 9:00〜10:00 と 13:00〜15:00 が埋まっている日
const BUSY = [
  { start: 540, end: 600 },
  { start: 780, end: 900 },
]

describe('findFreeGap', () => {
  it('前の枠の終わりから次の枠の始まりまでを返す', () => {
    expect(findFreeGap(660, BUSY, DAY)).toEqual({ start: 600, end: 780 })
  })

  it('枠が無ければ操作範囲の全体', () => {
    expect(findFreeGap(300, [], DAY)).toEqual(DAY)
  })

  it('枠の終わりちょうどは空き、始まりちょうどは埋まり（半開区間）', () => {
    expect(findFreeGap(600, BUSY, DAY)).toEqual({ start: 600, end: 780 })
    expect(findFreeGap(540, BUSY, DAY)).toBeNull()
  })

  it('反証: 既存の枠の中・操作範囲の外は null', () => {
    expect(findFreeGap(570, BUSY, DAY)).toBeNull()
    expect(findFreeGap(1440, BUSY, DAY)).toBeNull()
    expect(findFreeGap(-15, BUSY, DAY)).toBeNull()
  })

  it('入力順に依らない', () => {
    expect(findFreeGap(660, [...BUSY].reverse(), DAY)).toEqual(
      findFreeGap(660, BUSY, DAY),
    )
  })
})

describe('fitRangeToGap（ドロップ・クリックで作る枠）', () => {
  it('空いていればそのまま置ける', () => {
    expect(fitRangeToGap({ start: 600, end: 660 }, BUSY, DAY)).toEqual({
      start: 600,
      end: 660,
    })
  })

  it('次の枠にかかるぶんは手前で止める（12:30に1時間→13:00まで）', () => {
    expect(fitRangeToGap({ start: 750, end: 810 }, BUSY, DAY)).toEqual({
      start: 750,
      end: 780,
    })
  })

  it('反証: 既存の枠の上には置けない', () => {
    expect(fitRangeToGap({ start: 555, end: 615 }, BUSY, DAY)).toBeNull()
  })

  it('反証: 15分に満たない隙間には置けない', () => {
    const tight = [
      { start: 540, end: 600 },
      { start: 610, end: 700 },
    ]
    expect(fitRangeToGap({ start: 600, end: 660 }, tight, DAY)).toBeNull()
  })

  it('日の終わりで止める', () => {
    expect(fitRangeToGap({ start: 1410, end: 1470 }, [], DAY)).toEqual({
      start: 1410,
      end: 1440,
    })
  })
})

describe('dragRangeFromAnchor（空き時間のドラッグで作る枠）', () => {
  it('下へ引くと押し始めから現在位置まで', () => {
    expect(dragRangeFromAnchor(600, 690, BUSY, DAY)).toEqual({
      start: 600,
      end: 690,
    })
  })

  it('上へ引いても作れる（始点と終点を入れ替える）', () => {
    expect(dragRangeFromAnchor(720, 630, BUSY, DAY)).toEqual({
      start: 630,
      end: 720,
    })
  })

  it('隣の枠を越えて引いても境界で止まる', () => {
    expect(dragRangeFromAnchor(660, 1000, BUSY, DAY)).toEqual({
      start: 660,
      end: 780,
    })
    expect(dragRangeFromAnchor(660, 0, BUSY, DAY)).toEqual({
      start: 600,
      end: 660,
    })
  })

  it('動かさなければ最小の長さを下へ確保し、入らなければ上へ寄せる', () => {
    expect(dragRangeFromAnchor(600, 600, BUSY, DAY)).toEqual({
      start: 600,
      end: 615,
    })
    // スナップされていない位置（12:55）で押されても、隙間からはみ出さず上へ寄せる
    expect(dragRangeFromAnchor(775, 775, BUSY, DAY)).toEqual({
      start: 760,
      end: 775,
    })
  })

  it('反証: 既存の枠の中から引き始めても作れない', () => {
    expect(dragRangeFromAnchor(570, 700, BUSY, DAY)).toBeNull()
  })
})

describe('clampResize（境界線のドラッグ）', () => {
  const self = { start: 600, end: 660 }

  it('下端は次の枠の始まりで止まる', () => {
    expect(clampResize(self, 'end', 900, BUSY, DAY)).toEqual({
      start: 600,
      end: 780,
    })
  })

  it('上端は前の枠の終わりで止まる', () => {
    const later = { start: 660, end: 720 }
    expect(clampResize(later, 'start', 300, BUSY, DAY)).toEqual({
      start: 600,
      end: 720,
    })
  })

  it('空いている範囲では指定どおりに動く', () => {
    expect(clampResize(self, 'end', 720, BUSY, DAY)).toEqual({
      start: 600,
      end: 720,
    })
  })

  it('反証: 端を反対側まで引いても最小の長さは残る', () => {
    expect(clampResize(self, 'end', 300, BUSY, DAY)).toEqual({
      start: 600,
      end: 615,
    })
    expect(clampResize(self, 'start', 900, BUSY, DAY)).toEqual({
      start: 645,
      end: 660,
    })
  })

  it('隣に枠が無ければ操作範囲の端で止まる', () => {
    expect(clampResize(self, 'end', 5000, [], DAY)).toEqual({
      start: 600,
      end: 1440,
    })
  })
})

describe('canPlaceRange（枠の移動）', () => {
  it('空いていれば置ける。境界が接するだけなら置ける', () => {
    expect(canPlaceRange({ start: 600, end: 780 }, BUSY, DAY)).toBe(true)
  })

  it('反証: 少しでも重なれば置けない', () => {
    expect(canPlaceRange({ start: 585, end: 645 }, BUSY, DAY)).toBe(false)
    expect(canPlaceRange({ start: 720, end: 795 }, BUSY, DAY)).toBe(false)
  })

  it('反証: 既存の枠をまるごと覆う位置にも置けない', () => {
    expect(canPlaceRange({ start: 500, end: 1000 }, BUSY, DAY)).toBe(false)
  })

  it('反証: 操作範囲からはみ出す位置には置けない', () => {
    expect(canPlaceRange({ start: 1400, end: 1460 }, [], DAY)).toBe(false)
  })
})

describe('layoutDayColumn', () => {
  it('その日の欠片に位置・高さを付ける', () => {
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
    })
    expect(got[1]).toMatchObject({ top: 540, height: 60 })
  })
})
