import { Plus, StickyNote } from 'lucide-react'
import {
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { cn } from '@/lib/utils'
import {
  type DailyRecord,
  DEFAULT_RECORD_MINUTES,
  MINUTES_PER_DAY,
  RECORD_SNAP_MINUTES,
} from '@/shared/types/daily-record'
import {
  isActualDate,
  toAbsoluteRange,
} from '@/shared/utils/daily-record-utils'
import {
  addDays,
  dayStartAbsolute,
  formatDayLabel,
  formatDuration,
  formatMinute,
  toRecordSpan,
} from '../utils/record-time'
import {
  canPlaceRange,
  clampResize,
  dragRangeFromAnchor,
  fitRangeToGap,
  layoutDayColumn,
  type MinuteRange,
  pxToSnappedMinute,
} from '../utils/timeline-layout'

/** 1分あたりの高さ（1時間 = 48px） */
export const TIMELINE_PX_PER_MINUTE = 0.8
/** パレットから運ぶ案件idの種類（未分類は空文字） */
export const PROJECT_DRAG_TYPE = 'application/x-triplan-project'
/** キーボードで動かした後、保存するまでの待ち時間 */
export const KEYBOARD_COMMIT_DELAY_MS = 500

/** 開いたときに一番上へ見せる時刻 */
const INITIAL_SCROLL_HOUR = 7
const HOURS = Array.from({ length: 24 }, (_, hour) => hour)
const DAY_HEIGHT = MINUTES_PER_DAY * TIMELINE_PX_PER_MINUTE

type GestureKind = 'create' | 'move' | 'resize-start' | 'resize-end'

interface Gesture {
  kind: GestureKind
  /** 押し始めた位置（絶対分） */
  anchor: number
  recordId?: string
  /** 動かす前の時間帯（移動・伸縮） */
  origin?: MinuteRange
  moved: boolean
}

export interface TimelineGridProps {
  /** 表示する日付（1日 または 1週間） */
  days: readonly string[]
  records: readonly DailyRecord[]
  /** 業務日付の今日。これより前の計上日が実績（未読込は null） */
  asOf: string | null
  /** 作成・移動・伸縮ができるか（本人 or 代理入力の権限者） */
  canEdit: boolean
  /** その日が締め済みの月か */
  isDayClosed: (date: string) => boolean
  projectLabel: (projectId: string | null) => string
  projectColorClass: (projectId: string | null) => string
  /** 作成中（案件を選んでいる間）の時間帯。枠として薄く描く */
  pendingRange?: MinuteRange | null
  /** 空き時間をドラッグ／クリックして時間帯を決めた */
  onCreateRange: (range: MinuteRange) => void
  /** 枠を動かした・伸び縮みさせた */
  onChangeRange: (record: DailyRecord, range: MinuteRange) => void
  /** 枠を開く（クリック・Enter） */
  onOpenRecord: (record: DailyRecord) => void
  /** パレットの案件を落とした（未分類は null） */
  onDropProject: (projectId: string | null, range: MinuteRange) => void
  /** 見出しの「追加」ボタン（キーボードで枠を作る入口） */
  onAddForDay: (date: string) => void
}

/**
 * 時間軸（縦が時刻・横が日付）。Googleカレンダーや Outlook の予定表と同じ操作感で、
 * 1人の実行時間を枠として並べる。
 *
 * - 空き時間をドラッグすると新しい枠の時間帯になる（クリックだけなら1時間）
 * - 枠の本体をドラッグで移動、上下の端をドラッグで伸縮
 * - **同じ時間に2つの枠は置けない**。伸縮は隣の枠で止まり、重なる位置への移動は元へ戻る
 * - ドラッグ中は保存しない。指を離した時に1回だけ呼び出し側へ知らせる
 * - キーボード: 枠にフォーカスして Enter で開く／Alt+↑↓ で15分移動／Alt+Shift+↑↓ で
 *   終了を伸縮／Alt+←→ で前後の日へ
 */
export function TimelineGrid({
  days,
  records,
  asOf,
  canEdit,
  isDayClosed,
  projectLabel,
  projectColorClass,
  pendingRange = null,
  onCreateRange,
  onChangeRange,
  onOpenRecord,
  onDropProject,
  onAddForDay,
}: TimelineGridProps) {
  const columnRefs = useRef<Array<HTMLDivElement | null>>([])
  const gestureRef = useRef<Gesture | null>(null)
  /** 操作中の見た目（ドラッグ中の時間帯。保存はしていない） */
  const [draft, setDraft] = useState<{
    recordId: string | null
    range: MinuteRange
    invalid: boolean
  } | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const keyboardTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const keyboardDraft = useRef<{
    record: DailyRecord
    range: MinuteRange
  } | null>(null)

  // 開いたときは朝の時間帯が見える位置へ（0時から見せると、毎回スクロールが要る）
  const scrollRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop =
        INITIAL_SCROLL_HOUR * 60 * TIMELINE_PX_PER_MINUTE
    }
  }, [])

  const firstDay = days[0] ?? ''
  const bounds = useMemo<MinuteRange>(() => {
    const start = firstDay ? dayStartAbsolute(firstDay) : 0
    return { start, end: start + days.length * MINUTES_PER_DAY }
  }, [firstDay, days.length])

  const rangeById = useMemo(
    () => new Map(records.map((r) => [r.id, toAbsoluteRange(r)])),
    [records],
  )
  const othersOf = useCallback(
    (recordId: string | null): MinuteRange[] =>
      records.filter((r) => r.id !== recordId).map((r) => toAbsoluteRange(r)),
    [records],
  )

  /** 画面上の位置を絶対分へ（列の外へ出ても端の列として扱う） */
  const pointToAbsolute = useCallback(
    (clientX: number, clientY: number): number | null => {
      let dayIndex = -1
      let rect: DOMRect | null = null
      for (let i = 0; i < days.length; i++) {
        const el = columnRefs.current[i]
        if (!el) continue
        const r = el.getBoundingClientRect()
        if (dayIndex === -1 || clientX >= r.left) {
          dayIndex = i
          rect = r
        }
        if (clientX < r.right) break
      }
      if (dayIndex === -1 || !rect) return null
      const minute = pxToSnappedMinute(
        clientY - rect.top,
        TIMELINE_PX_PER_MINUTE,
      )
      return bounds.start + dayIndex * MINUTES_PER_DAY + minute
    },
    [days.length, bounds.start],
  )

  const isRangeClosed = useCallback(
    (range: MinuteRange) => {
      const span = toRecordSpan(range)
      const lastDay = Math.ceil(span.endMinute / MINUTES_PER_DAY) - 1
      for (let i = 0; i <= lastDay; i++) {
        if (isDayClosed(addDays(span.workDate, i))) return true
      }
      return false
    },
    [isDayClosed],
  )

  const endGesture = useCallback(() => {
    gestureRef.current = null
    setDraft(null)
  }, [])

  // ドラッグ中の移動・終了は window で受ける（列の外へ出ても追える）
  useEffect(() => {
    const handleMove = (event: PointerEvent) => {
      const gesture = gestureRef.current
      if (!gesture) return
      const current = pointToAbsolute(event.clientX, event.clientY)
      if (current === null) return
      if (current !== gesture.anchor) gesture.moved = true

      if (gesture.kind === 'create') {
        const range = dragRangeFromAnchor(
          gesture.anchor,
          current,
          othersOf(null),
          bounds,
        )
        if (range) setDraft({ recordId: null, range, invalid: false })
        return
      }
      const origin = gesture.origin
      const recordId = gesture.recordId ?? null
      if (!origin) return
      if (gesture.kind === 'move') {
        const delta = current - gesture.anchor
        const range = { start: origin.start + delta, end: origin.end + delta }
        setDraft({
          recordId,
          range,
          invalid: !canPlaceRange(range, othersOf(recordId), bounds),
        })
        return
      }
      const edge = gesture.kind === 'resize-start' ? 'start' : 'end'
      setDraft({
        recordId,
        range: clampResize(origin, edge, current, othersOf(recordId), bounds),
        invalid: false,
      })
    }

    const handleUp = (event: PointerEvent) => {
      const gesture = gestureRef.current
      if (!gesture) return
      const current =
        pointToAbsolute(event.clientX, event.clientY) ?? gesture.anchor
      const record = records.find((r) => r.id === gesture.recordId)
      endGesture()

      if (gesture.kind === 'create') {
        const occupied = othersOf(null)
        const range = gesture.moved
          ? dragRangeFromAnchor(gesture.anchor, current, occupied, bounds)
          : // クリックだけなら既定の長さ（1時間）。隣の枠があれば手前で縮む
            fitRangeToGap(
              {
                start: gesture.anchor,
                end: gesture.anchor + DEFAULT_RECORD_MINUTES,
              },
              occupied,
              bounds,
            )
        if (!range) return
        if (isRangeClosed(range)) {
          setAnnouncement('締め済みの月には作業記録を作れません')
          return
        }
        onCreateRange(range)
        return
      }
      if (!record || !gesture.origin) return
      if (!gesture.moved) {
        // 動かさずに離した＝クリック。枠を開く
        if (gesture.kind === 'move') onOpenRecord(record)
        return
      }
      const others = othersOf(record.id)
      let range: MinuteRange
      if (gesture.kind === 'move') {
        const delta = current - gesture.anchor
        range = {
          start: gesture.origin.start + delta,
          end: gesture.origin.end + delta,
        }
        if (!canPlaceRange(range, others, bounds)) {
          setAnnouncement('他の枠と重なるため、元の位置へ戻しました')
          return
        }
      } else {
        range = clampResize(
          gesture.origin,
          gesture.kind === 'resize-start' ? 'start' : 'end',
          current,
          others,
          bounds,
        )
      }
      if (
        range.start === gesture.origin.start &&
        range.end === gesture.origin.end
      ) {
        return
      }
      onChangeRange(record, range)
    }

    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && gestureRef.current) {
        endGesture()
        setAnnouncement('操作を取り消しました')
      }
    }

    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', handleUp)
    window.addEventListener('keydown', handleKey)
    return () => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleUp)
      window.removeEventListener('keydown', handleKey)
    }
  }, [
    pointToAbsolute,
    othersOf,
    bounds,
    records,
    endGesture,
    isRangeClosed,
    onCreateRange,
    onChangeRange,
    onOpenRecord,
  ])

  /** キーボードで動かした分を、少し待ってからまとめて保存する */
  const flushKeyboard = useCallback(() => {
    if (keyboardTimer.current) clearTimeout(keyboardTimer.current)
    keyboardTimer.current = null
    const pending = keyboardDraft.current
    keyboardDraft.current = null
    setDraft(null)
    if (pending) onChangeRange(pending.record, pending.range)
  }, [onChangeRange])

  useEffect(
    () => () => {
      if (keyboardTimer.current) clearTimeout(keyboardTimer.current)
    },
    [],
  )

  const startCreate = (event: ReactPointerEvent<HTMLDivElement>) => {
    // 枠の上で押したときは枠の操作（下の startRecordGesture）が受ける
    if (event.target !== event.currentTarget) return
    if (!canEdit || event.button !== 0) return
    const anchor = pointToAbsolute(event.clientX, event.clientY)
    if (anchor === null) return
    const range = dragRangeFromAnchor(anchor, anchor, othersOf(null), bounds)
    if (!range) return
    gestureRef.current = { kind: 'create', anchor, moved: false }
    setDraft({ recordId: null, range, invalid: false })
  }

  const startRecordGesture = (
    event: ReactPointerEvent<HTMLElement>,
    record: DailyRecord,
    kind: Exclude<GestureKind, 'create'>,
    /** 締め済みの日の枠は動かせない（開くだけ） */
    locked = false,
  ) => {
    if (event.button !== 0) return
    event.stopPropagation()
    const origin = rangeById.get(record.id)
    const anchor = pointToAbsolute(event.clientX, event.clientY)
    if (!origin || anchor === null) return
    if (!canEdit || locked) {
      // 読み取り専用でも、クリックで中身は開ける
      if (kind === 'move') onOpenRecord(record)
      return
    }
    gestureRef.current = {
      kind,
      anchor,
      recordId: record.id,
      origin,
      moved: false,
    }
  }

  const handleRecordKey = (
    event: ReactKeyboardEvent<HTMLElement>,
    record: DailyRecord,
  ) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      flushKeyboard()
      onOpenRecord(record)
      return
    }
    if (!canEdit || !event.altKey) return
    const base =
      keyboardDraft.current?.record.id === record.id
        ? keyboardDraft.current.range
        : rangeById.get(record.id)
    if (!base) return
    const others = othersOf(record.id)
    let next: MinuteRange | null = null
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const step =
        event.key === 'ArrowUp' ? -RECORD_SNAP_MINUTES : RECORD_SNAP_MINUTES
      next = event.shiftKey
        ? clampResize(base, 'end', base.end + step, others, bounds)
        : { start: base.start + step, end: base.end + step }
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const step =
        event.key === 'ArrowLeft' ? -MINUTES_PER_DAY : MINUTES_PER_DAY
      next = { start: base.start + step, end: base.end + step }
    }
    if (!next) return
    event.preventDefault()
    if (!canPlaceRange(next, others, bounds)) {
      setAnnouncement('他の枠と重なる、または表示の範囲を出るため動かせません')
      return
    }
    if (next.start === base.start && next.end === base.end) return
    keyboardDraft.current = { record, range: next }
    setDraft({ recordId: record.id, range: next, invalid: false })
    const span = toRecordSpan(next)
    setAnnouncement(
      `${formatDayLabel(span.workDate)} ${formatMinute(span.startMinute)}〜${formatMinute(span.endMinute, { asEnd: true })}`,
    )
    if (keyboardTimer.current) clearTimeout(keyboardTimer.current)
    keyboardTimer.current = setTimeout(flushKeyboard, KEYBOARD_COMMIT_DELAY_MS)
  }

  const handleDragOver = (
    event: ReactDragEvent<HTMLDivElement>,
    date: string,
  ) => {
    if (!canEdit || isDayClosed(date)) return
    if (!event.dataTransfer.types.includes(PROJECT_DRAG_TYPE)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }

  const handleDrop = (event: ReactDragEvent<HTMLDivElement>, date: string) => {
    if (!canEdit || isDayClosed(date)) return
    if (!event.dataTransfer.types.includes(PROJECT_DRAG_TYPE)) return
    event.preventDefault()
    const start = pointToAbsolute(event.clientX, event.clientY)
    if (start === null) return
    const range = fitRangeToGap(
      { start, end: start + DEFAULT_RECORD_MINUTES },
      othersOf(null),
      bounds,
    )
    if (!range) {
      setAnnouncement('その時間には既に作業記録があります')
      return
    }
    const projectId = event.dataTransfer.getData(PROJECT_DRAG_TYPE)
    onDropProject(projectId === '' ? null : projectId, range)
  }

  // 操作中の枠は、下書きの時間帯で描く（保存はしていない）
  const displayRecords = useMemo(() => {
    if (!draft?.recordId) return records
    return records.map((r) =>
      r.id === draft.recordId ? { ...r, ...toRecordSpan(draft.range) } : r,
    )
  }, [records, draft])

  /** 作成中の時間帯（ドラッグ中の下書き、または案件を選んでいる間の時間帯） */
  const ghostRange =
    draft && draft.recordId === null ? draft.range : pendingRange
  const ghost = ghostRange
    ? { id: '__ghost__', ...toRecordSpan(ghostRange) }
    : null

  return (
    <div className="rounded-md border border-border bg-card">
      <div
        className="grid border-b border-border"
        style={{
          gridTemplateColumns: `3rem repeat(${days.length}, minmax(0, 1fr))`,
        }}
      >
        <div />
        {days.map((date) => {
          const projectMinutes = layoutDayColumn(records, date, 1)
            .filter((f) => f.record.projectId !== null)
            .reduce((sum, f) => sum + (f.endMinute - f.startMinute), 0)
          return (
            <div
              key={date}
              className={cn(
                'flex items-center justify-between gap-1 border-l border-border px-2 py-1.5',
                date === asOf && 'bg-accent/40',
              )}
            >
              <div className="min-w-0">
                <p
                  className={cn(
                    'truncate text-sm font-medium',
                    date === asOf && 'text-primary',
                  )}
                >
                  {formatDayLabel(date)}
                  {date === asOf && (
                    <span className="ml-1 text-xs font-normal">今日</span>
                  )}
                </p>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {projectMinutes > 0 ? formatDuration(projectMinutes) : '—'}
                  {isDayClosed(date) && '・締め済み'}
                </p>
              </div>
              {canEdit && !isDayClosed(date) && (
                <button
                  type="button"
                  className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                  aria-label={`${formatDayLabel(date)}に作業記録を追加`}
                  onClick={() => onAddForDay(date)}
                >
                  <Plus className="h-4 w-4" aria-hidden />
                </button>
              )}
            </div>
          )
        })}
      </div>

      <div
        className="grid max-h-[65vh] overflow-y-auto"
        style={{
          gridTemplateColumns: `3rem repeat(${days.length}, minmax(0, 1fr))`,
        }}
        data-testid="timeline-scroll"
        ref={scrollRef}
        // 枠が1つも無い日でも、キーボードでこの領域へ入って上下にスクロールできるようにする（WCAG 2.1.1）
        // biome-ignore lint/a11y/noNoninteractiveTabindex: スクロールする領域はフォーカスできる必要がある
        tabIndex={0}
      >
        <div className="relative" style={{ height: DAY_HEIGHT }} aria-hidden>
          {HOURS.map((hour) => (
            <span
              key={hour}
              className="absolute right-1 -translate-y-1/2 text-[10px] text-muted-foreground tabular-nums"
              style={{ top: hour * 60 * TIMELINE_PX_PER_MINUTE }}
            >
              {hour === 0 ? '' : `${hour}:00`}
            </span>
          ))}
        </div>

        {days.map((date, dayIndex) => {
          const closed = isDayClosed(date)
          const fragments = layoutDayColumn(
            displayRecords,
            date,
            TIMELINE_PX_PER_MINUTE,
          )
          const ghostFragment = ghost
            ? layoutDayColumn([ghost], date, TIMELINE_PX_PER_MINUTE)[0]
            : undefined
          return (
            // biome-ignore lint/a11y/useSemanticElements: 日の列は時刻の位置で枠を並べる面で、fieldset の見た目・意味に合わない
            <div
              key={date}
              ref={(el) => {
                columnRefs.current[dayIndex] = el
              }}
              role="group"
              aria-label={`${formatDayLabel(date)}の作業記録`}
              data-date={date}
              className={cn(
                'relative touch-none border-l border-border select-none',
                closed && 'bg-muted/40',
                canEdit && !closed && 'cursor-crosshair',
              )}
              style={{ height: DAY_HEIGHT }}
              onPointerDown={closed ? undefined : startCreate}
              onDragOver={(event) => handleDragOver(event, date)}
              onDrop={(event) => handleDrop(event, date)}
            >
              {HOURS.map((hour) => (
                <div
                  key={hour}
                  className="pointer-events-none absolute inset-x-0 border-t border-border/60"
                  style={{ top: hour * 60 * TIMELINE_PX_PER_MINUTE }}
                  aria-hidden
                />
              ))}

              {ghostFragment && (
                <div
                  className="pointer-events-none absolute inset-x-1 rounded border-2 border-dashed border-primary bg-primary/10 px-1 text-xs text-primary"
                  style={{
                    top: ghostFragment.top,
                    height: ghostFragment.height,
                  }}
                  data-testid="timeline-ghost"
                >
                  {formatMinute(ghostFragment.startMinute)}〜
                  {formatMinute(ghostFragment.endMinute, { asEnd: true })}
                </div>
              )}

              {fragments.map((fragment) => {
                const { record } = fragment
                const planned = asOf !== null && !isActualDate(date, asOf)
                const dragging = draft?.recordId === record.id
                const label = projectLabel(record.projectId)
                const time = `${formatMinute(fragment.startMinute)}〜${formatMinute(fragment.endMinute, { asEnd: true })}`
                const compact = fragment.height < 34
                return (
                  // biome-ignore lint/a11y/useSemanticElements: 中に伸縮用のつまみ（別の操作対象）を持つため、button 要素の入れ子を避けて div にしている
                  <div
                    key={record.id}
                    role="button"
                    tabIndex={0}
                    data-record-id={record.id}
                    className={cn(
                      'absolute inset-x-1 overflow-hidden rounded border px-1.5 py-0.5 text-left text-xs text-foreground shadow-sm',
                      'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
                      projectColorClass(record.projectId),
                      planned
                        ? 'border-dashed border-foreground/50'
                        : 'border-foreground/20',
                      canEdit && !closed ? 'cursor-grab' : 'cursor-pointer',
                      dragging && 'z-10 opacity-80 shadow-md',
                      dragging && draft?.invalid && 'ring-2 ring-destructive',
                      fragment.continuesFromPrevDay &&
                        'rounded-t-none border-t-0',
                      fragment.continuesToNextDay &&
                        'rounded-b-none border-b-0',
                    )}
                    style={{ top: fragment.top, height: fragment.height }}
                    onPointerDown={(event) =>
                      startRecordGesture(event, record, 'move', closed)
                    }
                    onKeyDown={(event) =>
                      closed && event.altKey
                        ? undefined
                        : handleRecordKey(event, record)
                    }
                  >
                    {canEdit && !closed && !fragment.continuesFromPrevDay && (
                      <span
                        className="absolute inset-x-0 top-0 h-1.5 cursor-ns-resize"
                        data-resize="start"
                        aria-hidden
                        onPointerDown={(event) =>
                          startRecordGesture(event, record, 'resize-start')
                        }
                      />
                    )}
                    <span
                      className={cn(
                        'pointer-events-none flex gap-1',
                        compact ? 'items-center' : 'flex-col',
                      )}
                    >
                      <span className="truncate font-medium">{label} </span>
                      <span className="flex shrink-0 items-center gap-1 tabular-nums opacity-80">
                        {time}
                        {planned && (
                          <span className="rounded bg-background/70 px-1 text-[10px]">
                            予定
                          </span>
                        )}
                        {record.canReadNote && record.note && (
                          <StickyNote
                            className="h-3 w-3"
                            aria-label="メモあり"
                          />
                        )}
                        <span className="sr-only">
                          {planned ? '' : ' 実績'}
                          {record.enteredAsProxy ? ' 代理入力' : ''}
                        </span>
                      </span>
                    </span>
                    {canEdit && !closed && !fragment.continuesToNextDay && (
                      <span
                        className="absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize"
                        data-resize="end"
                        aria-hidden
                        onPointerDown={(event) =>
                          startRecordGesture(event, record, 'resize-end')
                        }
                      />
                    )}
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>
      <p className="sr-only" aria-live="polite" role="status">
        {announcement}
      </p>
    </div>
  )
}
