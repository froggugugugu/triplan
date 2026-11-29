/**
 * 時間軸ビューの配置計算（純関数）。ARCH §9.2。
 *
 * - 1分あたりの高さは定数（既定 1px/分 = 1時間 60px）
 * - 日をまたぐ枠は各日の列で切り取り、続きのある側に印を付ける（FR-005）
 * - 同じ担当者の枠は重ならない（D20）。作成・伸縮・移動は空き時間の中へ収める
 */

import {
  MINUTES_PER_DAY,
  RECORD_SNAP_MINUTES,
} from '@/shared/types/daily-record'

export const PX_PER_MINUTE = 1

export function minuteToPx(
  minute: number,
  pxPerMinute = PX_PER_MINUTE,
): number {
  return minute * pxPerMinute
}

/** ピクセル位置を15分スナップの分へ変換し、[min, max] に収める（既定は 0〜1440） */
export function pxToSnappedMinute(
  px: number,
  pxPerMinute = PX_PER_MINUTE,
  { min = 0, max = MINUTES_PER_DAY }: { min?: number; max?: number } = {},
): number {
  const snapped =
    Math.round(px / pxPerMinute / RECORD_SNAP_MINUTES) * RECORD_SNAP_MINUTES
  return Math.min(max, Math.max(min, snapped))
}

export type TimelineRecord = {
  id: string
  workDate: string
  startMinute: number
  endMinute: number
}

export type DaySlice = {
  /** その日の 0 時からの分（0〜1440） */
  startMinute: number
  endMinute: number
  continuesFromPrevDay: boolean
  continuesToNextDay: boolean
}

function daysBetween(from: string, to: string): number {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)
  return Math.round(ms / 86_400_000)
}

/** 枠のうち `date` にかかる欠片。かからなければ null */
export function sliceRecordForDay(
  record: TimelineRecord,
  date: string,
): DaySlice | null {
  const dayStart = daysBetween(record.workDate, date) * MINUTES_PER_DAY
  const dayEnd = dayStart + MINUTES_PER_DAY
  const from = Math.max(record.startMinute, dayStart)
  const to = Math.min(record.endMinute, dayEnd)
  if (to <= from) return null
  return {
    startMinute: from - dayStart,
    endMinute: to - dayStart,
    continuesFromPrevDay: record.startMinute < dayStart,
    continuesToNextDay: record.endMinute > dayEnd,
  }
}

/** 絶対軸（分）での半開区間 [start, end) */
export type MinuteRange = { start: number; end: number }

/**
 * `at` を含む空き時間（前の枠の終わり〜次の枠の始まり）を返す。
 * `at` が既存の枠の中なら null。`bounds` は操作できる範囲（表示中の期間など）
 */
export function findFreeGap(
  at: number,
  occupied: readonly MinuteRange[],
  bounds: MinuteRange,
): MinuteRange | null {
  if (at < bounds.start || at >= bounds.end) return null
  let start = bounds.start
  let end = bounds.end
  for (const range of occupied) {
    if (range.start <= at && at < range.end) return null
    if (range.end <= at) start = Math.max(start, range.end)
    else if (range.start > at) end = Math.min(end, range.start)
  }
  return { start, end }
}

/**
 * 新しい枠を空き時間へ収める（パレットからのドロップ・空き時間のクリック）。
 * 開始位置が空いていれば、次の枠の手前で終わるように縮める。
 * 開始位置が既存の枠の中、または収めた長さが `minLength` 未満なら置けない（null）
 */
export function fitRangeToGap(
  range: MinuteRange,
  occupied: readonly MinuteRange[],
  bounds: MinuteRange,
  minLength = RECORD_SNAP_MINUTES,
): MinuteRange | null {
  const gap = findFreeGap(range.start, occupied, bounds)
  if (!gap) return null
  const fitted = { start: range.start, end: Math.min(range.end, gap.end) }
  return fitted.end - fitted.start >= minLength ? fitted : null
}

/**
 * 空き時間をドラッグして枠を作るときの範囲。押し始めた位置（`anchor`）から
 * 上下どちらへ引いても、隣の枠の境界で止まる。`anchor` が既存の枠の中なら null。
 * 動かしていない（長さ0）ときは `minLength` ぶんを下へ確保し、入らなければ上へ寄せる
 */
export function dragRangeFromAnchor(
  anchor: number,
  current: number,
  occupied: readonly MinuteRange[],
  bounds: MinuteRange,
  minLength = RECORD_SNAP_MINUTES,
): MinuteRange | null {
  const gap = findFreeGap(anchor, occupied, bounds)
  if (!gap || gap.end - gap.start < minLength) return null
  let start = Math.max(gap.start, Math.min(anchor, current))
  let end = Math.min(gap.end, Math.max(anchor, current))
  if (end - start < minLength) {
    if (start + minLength <= gap.end) end = start + minLength
    else start = end - minLength
  }
  return { start, end }
}

/**
 * 境界線のドラッグ（伸縮）。動かす端を隣の枠の境界と `minLength` で止める。
 * `others` は自分以外の枠
 */
export function clampResize(
  range: MinuteRange,
  edge: 'start' | 'end',
  proposed: number,
  others: readonly MinuteRange[],
  bounds: MinuteRange,
  minLength = RECORD_SNAP_MINUTES,
): MinuteRange {
  if (edge === 'end') {
    let limit = bounds.end
    for (const other of others) {
      if (other.start >= range.end) limit = Math.min(limit, other.start)
    }
    const end = Math.min(limit, Math.max(range.start + minLength, proposed))
    return { start: range.start, end }
  }
  let limit = bounds.start
  for (const other of others) {
    if (other.end <= range.start) limit = Math.max(limit, other.end)
  }
  const start = Math.max(limit, Math.min(range.end - minLength, proposed))
  return { start, end: range.end }
}

/** 長さを保ったままその位置へ置けるか（枠の移動）。重なるなら置けない＝元の位置へ戻す */
export function canPlaceRange(
  range: MinuteRange,
  others: readonly MinuteRange[],
  bounds: MinuteRange,
): boolean {
  if (range.start < bounds.start || range.end > bounds.end) return false
  return others.every(
    (other) => range.end <= other.start || other.end <= range.start,
  )
}

export type DayFragment<R extends TimelineRecord> = DaySlice & {
  record: R
  top: number
  height: number
}

/** `date` の列に描く欠片（開始の早い順）。位置・高さを付ける（枠は重ならないので1列） */
export function layoutDayColumn<R extends TimelineRecord>(
  records: readonly R[],
  date: string,
  pxPerMinute = PX_PER_MINUTE,
): Array<DayFragment<R>> {
  const slices = records.flatMap((record) => {
    const slice = sliceRecordForDay(record, date)
    return slice ? [{ record, slice }] : []
  })
  return slices
    .map(({ record, slice }) => ({
      ...slice,
      record,
      top: minuteToPx(slice.startMinute, pxPerMinute),
      height: minuteToPx(slice.endMinute - slice.startMinute, pxPerMinute),
    }))
    .sort(
      (a, b) =>
        a.startMinute - b.startMinute ||
        (a.record.id < b.record.id ? -1 : a.record.id > b.record.id ? 1 : 0),
    )
}
