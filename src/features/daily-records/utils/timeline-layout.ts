/**
 * 時間軸ビューの配置計算（純関数）。ARCH §9.2。
 *
 * - 1分あたりの高さは定数（既定 1px/分 = 1時間 60px）
 * - 日をまたぐ枠は各日の列で切り取り、続きのある側に印を付ける（FR-005）
 * - 重なり（D14）は区間グラフの列割り当て（開始順に並べて空いている列に詰める）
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

export type OverlapItem = { id: string; startMinute: number; endMinute: number }
export type OverlapPosition = { column: number; columnCount: number }

/**
 * 重なる枠を横に並べる列を割り当てる。開始の早い順（同時なら長い順・id 昇順）に、
 * 空いている最も左の列へ詰める。列数は重なりの塊ごとの同時に重なる最大数
 */
export function assignOverlapColumns(
  items: readonly OverlapItem[],
): Map<string, OverlapPosition> {
  const sorted = [...items].sort(
    (a, b) =>
      a.startMinute - b.startMinute ||
      b.endMinute - a.endMinute ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )
  const result = new Map<string, OverlapPosition>()
  let cluster: Array<{ id: string; column: number }> = []
  let columnEnds: number[] = []
  let clusterEnd = Number.NEGATIVE_INFINITY

  const flush = () => {
    for (const c of cluster) {
      result.set(c.id, { column: c.column, columnCount: columnEnds.length })
    }
    cluster = []
    columnEnds = []
  }

  for (const item of sorted) {
    if (item.startMinute >= clusterEnd) {
      flush()
      clusterEnd = item.endMinute
    } else {
      clusterEnd = Math.max(clusterEnd, item.endMinute)
    }
    let column = columnEnds.findIndex((end) => end <= item.startMinute)
    if (column === -1) {
      column = columnEnds.length
      columnEnds.push(item.endMinute)
    } else {
      columnEnds[column] = item.endMinute
    }
    cluster.push({ id: item.id, column })
  }
  flush()
  return result
}

export type DayFragment<R extends TimelineRecord> = DaySlice &
  OverlapPosition & {
    record: R
    top: number
    height: number
  }

/** `date` の列に描く欠片（開始の早い順）。位置・高さ・重なりの列を付ける */
export function layoutDayColumn<R extends TimelineRecord>(
  records: readonly R[],
  date: string,
  pxPerMinute = PX_PER_MINUTE,
): Array<DayFragment<R>> {
  const slices = records.flatMap((record) => {
    const slice = sliceRecordForDay(record, date)
    return slice ? [{ record, slice }] : []
  })
  const columns = assignOverlapColumns(
    slices.map(({ record, slice }) => ({
      id: record.id,
      startMinute: slice.startMinute,
      endMinute: slice.endMinute,
    })),
  )
  return slices
    .map(({ record, slice }) => ({
      ...slice,
      ...(columns.get(record.id) ?? { column: 0, columnCount: 1 }),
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
