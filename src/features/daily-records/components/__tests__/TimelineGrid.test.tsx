import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DailyRecord } from '@/shared/types/daily-record'
import { dayStartAbsolute } from '../../utils/record-time'
import {
  KEYBOARD_COMMIT_DELAY_MS,
  PROJECT_DRAG_TYPE,
  TIMELINE_PX_PER_MINUTE,
  TimelineGrid,
  type TimelineGridProps,
} from '../TimelineGrid'

const MEMBER = '00000000-0000-4000-8000-0000000000a1'
const PROJECT = '00000000-0000-4000-8000-0000000000b1'
const DAY1 = '2026-11-10'
const DAY2 = '2026-11-11'
const COLUMN_WIDTH = 200
const base = dayStartAbsolute(DAY1)

function record(overrides: Partial<DailyRecord> = {}): DailyRecord {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    memberId: MEMBER,
    projectId: PROJECT,
    workDate: DAY1,
    startMinute: 540,
    endMinute: 600,
    canReadNote: true,
    enteredByName: '本人',
    enteredAsProxy: false,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...overrides,
  }
}

function setup(overrides: Partial<TimelineGridProps> = {}) {
  const props: TimelineGridProps = {
    days: [DAY1, DAY2],
    records: [record()],
    asOf: DAY2,
    canEdit: true,
    isDayClosed: () => false,
    projectLabel: (id) => (id ? 'P001 案件' : '未分類'),
    projectColorClass: () => 'bg-record-1',
    onCreateRange: vi.fn(),
    onChangeRange: vi.fn(),
    onOpenRecord: vi.fn(),
    onDropProject: vi.fn(),
    onAddForDay: vi.fn(),
    ...overrides,
  }
  const view = render(<TimelineGrid {...props} />)
  // jsdom は配置を計算しないので、列の位置を与える（1列 200px、上端 0）
  const columns = view.container.querySelectorAll<HTMLElement>('[data-date]')
  columns.forEach((column, index) => {
    column.getBoundingClientRect = () =>
      ({
        left: index * COLUMN_WIDTH,
        right: (index + 1) * COLUMN_WIDTH,
        top: 0,
        bottom: 1440 * TIMELINE_PX_PER_MINUTE,
        width: COLUMN_WIDTH,
        height: 1440 * TIMELINE_PX_PER_MINUTE,
        x: index * COLUMN_WIDTH,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect
  })
  return { props, columns, ...view }
}

/** 列（0始まり）と、その日の0時からの分を、画面上の位置へ */
const at = (dayIndex: number, minute: number) => ({
  clientX: dayIndex * COLUMN_WIDTH + 50,
  clientY: minute * TIMELINE_PX_PER_MINUTE,
})

// jsdom の PointerEvent は座標を持たないことがあるため、MouseEvent を pointer の種類で送る
function pointer(
  target: EventTarget,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  point: { clientX: number; clientY: number },
) {
  act(() => {
    target.dispatchEvent(
      new MouseEvent(type, { bubbles: true, button: 0, ...point }),
    )
  })
}

const block = () => screen.getByRole('button', { name: /P001 案件/ })

describe('TimelineGrid: 表示', () => {
  it('日ごとの列に枠を並べ、今日より先の枠は「予定」、過ぎた日の枠は実績として示す', () => {
    setup({
      records: [
        record(),
        record({
          id: '00000000-0000-4000-8000-000000000002',
          workDate: DAY2,
        }),
      ],
    })
    const day1 = screen.getByRole('group', { name: /11\/10（火）の作業記録/ })
    const day2 = screen.getByRole('group', { name: /11\/11（水）の作業記録/ })
    expect(day1.querySelector('[role="button"]')?.textContent).toContain('実績')
    expect(day2.querySelector('[role="button"]')?.textContent).toContain('予定')
  })

  it('日の合計は案件のある枠だけを数え、所定を超えても警告の色・文言を出さない', () => {
    const { container } = setup({
      records: [
        record({ startMinute: 0, endMinute: 720 }),
        record({
          id: '00000000-0000-4000-8000-000000000002',
          projectId: null,
          startMinute: 720,
          endMinute: 780,
        }),
      ],
    })
    expect(screen.getByText('12時間')).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/超過|残業/)
    expect(container.querySelector('.text-destructive')).toBeNull()
  })

  it('日をまたぐ枠は、両方の日の列に続きとして描く', () => {
    setup({ records: [record({ startMinute: 1320, endMinute: 1560 })] })
    expect(screen.getAllByRole('button', { name: /P001 案件/ })).toHaveLength(2)
  })
})

describe('TimelineGrid: 空き時間からの作成', () => {
  it('ドラッグした範囲を、指を離した時に1回だけ知らせる（ドラッグ中は知らせない）', () => {
    const { props, columns } = setup()
    const column = columns[0] as HTMLElement
    pointer(column, 'pointerdown', at(0, 780))
    pointer(window, 'pointermove', at(0, 810))
    pointer(window, 'pointermove', at(0, 870))
    expect(props.onCreateRange).not.toHaveBeenCalled()
    expect(screen.getByTestId('timeline-ghost')).toHaveTextContent(
      '13:00〜14:30',
    )
    pointer(window, 'pointerup', at(0, 870))
    expect(props.onCreateRange).toHaveBeenCalledTimes(1)
    expect(props.onCreateRange).toHaveBeenCalledWith({
      start: base + 780,
      end: base + 870,
    })
  })

  it('クリックだけなら1時間。次の枠が近ければ手前で縮む', () => {
    const { props, columns } = setup()
    const column = columns[0] as HTMLElement
    pointer(column, 'pointerdown', at(0, 780))
    pointer(window, 'pointerup', at(0, 780))
    expect(props.onCreateRange).toHaveBeenLastCalledWith({
      start: base + 780,
      end: base + 840,
    })
    // 8:30 をクリック → 9:00 の枠の手前で止まる
    pointer(column, 'pointerdown', at(0, 510))
    pointer(window, 'pointerup', at(0, 510))
    expect(props.onCreateRange).toHaveBeenLastCalledWith({
      start: base + 510,
      end: base + 540,
    })
  })

  it('反証: ドラッグは隣の枠の境界で止まる（既存の枠へ食い込む範囲にならない）', () => {
    const { props, columns } = setup()
    const column = columns[0] as HTMLElement
    // 10:30 から上へ 8:00 まで引く → 9:00〜10:00 の枠の終わり（10:00）で止まる
    pointer(column, 'pointerdown', at(0, 630))
    pointer(window, 'pointermove', at(0, 480))
    pointer(window, 'pointerup', at(0, 480))
    expect(props.onCreateRange).toHaveBeenCalledWith({
      start: base + 600,
      end: base + 630,
    })
  })

  it('反証: 読み取り専用・締め済みの日では作成が始まらない', () => {
    const readOnly = setup({ canEdit: false })
    pointer(readOnly.columns[0] as HTMLElement, 'pointerdown', at(0, 780))
    pointer(window, 'pointerup', at(0, 780))
    expect(readOnly.props.onCreateRange).not.toHaveBeenCalled()
    readOnly.unmount()

    const closed = setup({ isDayClosed: (date) => date === DAY1 })
    pointer(closed.columns[0] as HTMLElement, 'pointerdown', at(0, 780))
    pointer(window, 'pointerup', at(0, 780))
    expect(closed.props.onCreateRange).not.toHaveBeenCalled()
    expect(
      screen.queryByRole('button', { name: /11\/10（火）に作業記録を追加/ }),
    ).toBeNull()
  })

  it('Escape で作成を取り消せる', () => {
    const { props, columns } = setup()
    pointer(columns[0] as HTMLElement, 'pointerdown', at(0, 780))
    pointer(window, 'pointermove', at(0, 870))
    fireEvent.keyDown(window, { key: 'Escape' })
    pointer(window, 'pointerup', at(0, 870))
    expect(props.onCreateRange).not.toHaveBeenCalled()
    expect(screen.queryByTestId('timeline-ghost')).toBeNull()
  })
})

describe('TimelineGrid: 枠の移動と伸縮', () => {
  it('移動は離した時に1回だけ知らせる。別の日へも動かせる', () => {
    const { props } = setup()
    pointer(block(), 'pointerdown', at(0, 570))
    pointer(window, 'pointermove', at(0, 600))
    pointer(window, 'pointermove', at(1, 690))
    expect(props.onChangeRange).not.toHaveBeenCalled()
    pointer(window, 'pointerup', at(1, 690))
    expect(props.onChangeRange).toHaveBeenCalledTimes(1)
    // 9:00〜10:00 を、翌日へ・2時間うしろへ
    expect(props.onChangeRange).toHaveBeenCalledWith(
      expect.objectContaining({ id: record().id }),
      { start: base + 1440 + 660, end: base + 1440 + 720 },
    )
  })

  it('反証: 他の枠と重なる位置へは動かせず、理由を伝える', () => {
    const other = record({
      id: '00000000-0000-4000-8000-000000000002',
      startMinute: 780,
      endMinute: 840,
    })
    const { props } = setup({ records: [record(), other] })
    const first = screen.getAllByRole('button', { name: /P001 案件/ })[0]
    pointer(first as HTMLElement, 'pointerdown', at(0, 570))
    pointer(window, 'pointermove', at(0, 810))
    pointer(window, 'pointerup', at(0, 810))
    expect(props.onChangeRange).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent(
      '他の枠と重なるため、元の位置へ戻しました',
    )
  })

  it('動かさずに離したら、枠を開く（保存はしない）', () => {
    const { props } = setup()
    pointer(block(), 'pointerdown', at(0, 570))
    pointer(window, 'pointerup', at(0, 570))
    expect(props.onOpenRecord).toHaveBeenCalledTimes(1)
    expect(props.onChangeRange).not.toHaveBeenCalled()
  })

  it('下端を引くと終了が伸び、隣の枠の手前と最小15分で止まる', () => {
    const other = record({
      id: '00000000-0000-4000-8000-000000000002',
      startMinute: 660,
      endMinute: 720,
    })
    const { props, container } = setup({ records: [record(), other] })
    const handle = container.querySelector(
      `[data-record-id="${record().id}"] [data-resize="end"]`,
    ) as HTMLElement
    // 12:30 まで引いても、11:00 の枠の手前で止まる
    pointer(handle, 'pointerdown', at(0, 600))
    pointer(window, 'pointermove', at(0, 750))
    pointer(window, 'pointerup', at(0, 750))
    expect(props.onChangeRange).toHaveBeenLastCalledWith(expect.anything(), {
      start: base + 540,
      end: base + 660,
    })
    // 開始より上へ引いても、15分は残る
    pointer(handle, 'pointerdown', at(0, 600))
    pointer(window, 'pointermove', at(0, 300))
    pointer(window, 'pointerup', at(0, 300))
    expect(props.onChangeRange).toHaveBeenLastCalledWith(expect.anything(), {
      start: base + 540,
      end: base + 555,
    })
  })

  it('反証: 読み取り専用では動かせず、押すと開くだけ。伸縮のつまみも無い', () => {
    const { props, container } = setup({ canEdit: false })
    expect(container.querySelector('[data-resize]')).toBeNull()
    pointer(block(), 'pointerdown', at(0, 570))
    pointer(window, 'pointermove', at(0, 700))
    pointer(window, 'pointerup', at(0, 700))
    expect(props.onChangeRange).not.toHaveBeenCalled()
    expect(props.onOpenRecord).toHaveBeenCalledTimes(1)
  })
})

describe('TimelineGrid: キーボード', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('Enter で開く', () => {
    const { props } = setup()
    fireEvent.keyDown(block(), { key: 'Enter' })
    expect(props.onOpenRecord).toHaveBeenCalledTimes(1)
  })

  it('Alt+↓ を続けて押しても、保存は少し待ってから1回だけ', () => {
    const { props } = setup()
    fireEvent.keyDown(block(), { key: 'ArrowDown', altKey: true })
    fireEvent.keyDown(block(), { key: 'ArrowDown', altKey: true })
    fireEvent.keyDown(block(), { key: 'ArrowDown', altKey: true })
    expect(props.onChangeRange).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(KEYBOARD_COMMIT_DELAY_MS)
    })
    expect(props.onChangeRange).toHaveBeenCalledTimes(1)
    expect(props.onChangeRange).toHaveBeenCalledWith(expect.anything(), {
      start: base + 585,
      end: base + 645,
    })
  })

  it('Alt+Shift+↓ は終了だけを伸ばし、Alt+→ は翌日へ動かす', () => {
    const { props } = setup()
    fireEvent.keyDown(block(), {
      key: 'ArrowDown',
      altKey: true,
      shiftKey: true,
    })
    act(() => {
      vi.advanceTimersByTime(KEYBOARD_COMMIT_DELAY_MS)
    })
    expect(props.onChangeRange).toHaveBeenLastCalledWith(expect.anything(), {
      start: base + 540,
      end: base + 615,
    })
    fireEvent.keyDown(block(), { key: 'ArrowRight', altKey: true })
    act(() => {
      vi.advanceTimersByTime(KEYBOARD_COMMIT_DELAY_MS)
    })
    expect(props.onChangeRange).toHaveBeenLastCalledWith(expect.anything(), {
      start: base + 1440 + 540,
      end: base + 1440 + 600,
    })
  })

  it('反証: 隣の枠へ重なる移動・表示の範囲を出る移動はせず、理由を伝える', () => {
    const other = record({
      id: '00000000-0000-4000-8000-000000000002',
      startMinute: 600,
      endMinute: 660,
    })
    const { props } = setup({ records: [record(), other] })
    const first = screen.getAllByRole('button', { name: /P001 案件/ })[0]
    fireEvent.keyDown(first as HTMLElement, { key: 'ArrowDown', altKey: true })
    fireEvent.keyDown(first as HTMLElement, { key: 'ArrowLeft', altKey: true })
    act(() => {
      vi.advanceTimersByTime(KEYBOARD_COMMIT_DELAY_MS)
    })
    expect(props.onChangeRange).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent('動かせません')
  })
})

describe('TimelineGrid: パレットからのドロップ', () => {
  // jsdom の DragEvent は座標を持たないため、MouseEvent に dataTransfer を付けて送る
  const drop = (
    column: HTMLElement,
    projectId: string,
    minute: number,
    types: string[] = [PROJECT_DRAG_TYPE],
  ) => {
    const event = new MouseEvent('drop', {
      bubbles: true,
      cancelable: true,
      ...at(0, minute),
    })
    Object.defineProperty(event, 'dataTransfer', {
      value: { types, getData: () => projectId },
    })
    act(() => {
      column.dispatchEvent(event)
    })
  }

  it('落とした位置から1時間の枠として知らせる（未分類は null）', () => {
    const { props, columns } = setup()
    drop(columns[0] as HTMLElement, PROJECT, 780)
    expect(props.onDropProject).toHaveBeenLastCalledWith(PROJECT, {
      start: base + 780,
      end: base + 840,
    })
    drop(columns[0] as HTMLElement, '', 900)
    expect(props.onDropProject).toHaveBeenLastCalledWith(null, {
      start: base + 900,
      end: base + 960,
    })
  })

  it('反証: 既存の枠の上へは落とせない。次の枠の手前では縮む', () => {
    const { props, columns } = setup()
    drop(columns[0] as HTMLElement, PROJECT, 570)
    expect(props.onDropProject).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent(
      'その時間には既に作業記録があります',
    )
    drop(columns[0] as HTMLElement, PROJECT, 510)
    expect(props.onDropProject).toHaveBeenLastCalledWith(PROJECT, {
      start: base + 510,
      end: base + 540,
    })
  })

  it('反証: 案件の札以外のドロップ・読み取り専用・締め済みの日は受け付けない', () => {
    const { props, columns } = setup()
    drop(columns[0] as HTMLElement, PROJECT, 780, ['text/plain'])
    expect(props.onDropProject).not.toHaveBeenCalled()
    cleanup()

    const readOnly = setup({ canEdit: false })
    drop(readOnly.columns[0] as HTMLElement, PROJECT, 780)
    expect(readOnly.props.onDropProject).not.toHaveBeenCalled()
    cleanup()

    const closed = setup({ isDayClosed: () => true })
    drop(closed.columns[0] as HTMLElement, PROJECT, 780)
    expect(closed.props.onDropProject).not.toHaveBeenCalled()
  })
})
