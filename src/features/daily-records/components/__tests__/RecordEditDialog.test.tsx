import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { DailyRecord } from '@/shared/types/daily-record'
import { type RecordDialogTarget, RecordEditDialog } from '../RecordEditDialog'

const MEMBER = '00000000-0000-4000-8000-0000000000a1'
const PROJECT = '00000000-0000-4000-8000-0000000000b1'
const OTHER_PROJECT = '00000000-0000-4000-8000-0000000000b2'

function record(overrides: Partial<DailyRecord> = {}): DailyRecord {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    memberId: MEMBER,
    projectId: PROJECT,
    workDate: '2026-11-10',
    startMinute: 540,
    endMinute: 600,
    note: '本人のメモ',
    canReadNote: true,
    enteredByName: '本人',
    enteredAsProxy: false,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...overrides,
  }
}

function setup(
  target: RecordDialogTarget,
  overrides: Partial<Parameters<typeof RecordEditDialog>[0]> = {},
) {
  const props = {
    target,
    memberId: MEMBER,
    records: target.record ? [target.record] : [],
    quickProjects: [{ id: PROJECT, label: 'P001 案件' }],
    allProjects: [
      { id: PROJECT, label: 'P001 案件' },
      { id: OTHER_PROJECT, label: 'P002 別案件' },
    ],
    canEdit: true,
    isMonthClosed: () => false,
    onCreate: vi.fn(),
    onUpdate: vi.fn(),
    onDelete: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  }
  render(<RecordEditDialog {...props} />)
  return props
}

const createTarget = (
  overrides: Partial<RecordDialogTarget['initial']> = {},
): RecordDialogTarget => ({
  record: null,
  initial: {
    workDate: '2026-11-10',
    startMinute: 780,
    endMinute: 840,
    projectId: null,
    ...overrides,
  },
})
const editTarget = (rec: DailyRecord): RecordDialogTarget => ({
  record: rec,
  initial: {
    workDate: rec.workDate,
    startMinute: rec.startMinute,
    endMinute: rec.endMinute,
    projectId: rec.projectId,
  },
})

describe('RecordEditDialog: 作成', () => {
  it('案件の札を押すだけで、その時間帯の枠を作る', () => {
    const props = setup(createTarget())
    expect(screen.getByText(/11\/10（火） 13:00〜14:00（1時間）/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'P001 案件' }))
    expect(props.onCreate).toHaveBeenCalledWith({
      memberId: MEMBER,
      projectId: PROJECT,
      workDate: '2026-11-10',
      startMinute: 780,
      endMinute: 840,
    })
    expect(props.onClose).toHaveBeenCalled()
  })

  it('未分類でも作れる。メモを書けば一緒に送る', () => {
    const props = setup(createTarget())
    fireEvent.change(screen.getByLabelText('メモ'), {
      target: { value: '調べもの' },
    })
    fireEvent.click(screen.getByRole('button', { name: '未分類で追加' }))
    expect(props.onCreate).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: null, note: '調べもの' }),
    )
  })

  it('開始を動かすと、長さを保って終了も動く', () => {
    const props = setup(createTarget())
    fireEvent.change(screen.getByLabelText('開始'), {
      target: { value: '900' },
    })
    expect(screen.getByLabelText('終了')).toHaveValue('960')
    fireEvent.click(screen.getByRole('button', { name: '追加' }))
    expect(props.onCreate).toHaveBeenCalledWith(
      expect.objectContaining({ startMinute: 900, endMinute: 960 }),
    )
  })

  it('反証: 他の枠と重なる時間は保存できず、どの枠と重なるかを示す', () => {
    const props = setup(createTarget({ startMinute: 570, endMinute: 630 }), {
      records: [record()],
    })
    expect(screen.getByRole('alert')).toHaveTextContent(
      '他の作業記録（11/10（火） 9:00〜10:00）と時間が重なっています',
    )
    expect(screen.getByRole('button', { name: '追加' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'P001 案件' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'P001 案件' }))
    expect(props.onCreate).not.toHaveBeenCalled()
    // 接するだけ（10:00 から）なら保存できる
    fireEvent.change(screen.getByLabelText('開始'), {
      target: { value: '600' },
    })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: '追加' })).toBeEnabled()
  })

  it('反証: 締め済みの月（日またぎで片側だけでも）は保存できない', () => {
    setup(
      createTarget({
        workDate: '2026-10-31',
        startMinute: 1380,
        endMinute: 1500,
      }),
      { isMonthClosed: (month) => month === '2026-11' },
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      '2026-11は締め済みのため変更できません',
    )
    expect(screen.getByRole('button', { name: '追加' })).toBeDisabled()
  })

  it('終了の選択肢は開始より後だけ。翌日へ伸ばす時刻には印が付く', () => {
    setup(createTarget({ startMinute: 1380, endMinute: 1425 }))
    const options = Array.from(
      (screen.getByLabelText('終了') as HTMLSelectElement).options,
    ).map((o) => o.textContent)
    expect(options[0]).toBe('23:15')
    expect(options).toContain('24:00')
    expect(options).toContain('翌2:00')
  })
})

describe('RecordEditDialog: 変更', () => {
  it('変えた項目だけを送る', () => {
    const rec = record()
    const props = setup(editTarget(rec))
    fireEvent.change(screen.getByLabelText('終了'), {
      target: { value: '660' },
    })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(props.onUpdate).toHaveBeenCalledWith(rec.id, { endMinute: 660 })
  })

  it('何も変えずに保存しても送らない', () => {
    const props = setup(editTarget(record()))
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(props.onUpdate).not.toHaveBeenCalled()
    expect(props.onClose).toHaveBeenCalled()
  })

  it('メモを空にしたら、空文字を送る（サーバーが「メモなし」にする）', () => {
    const rec = record()
    const props = setup(editTarget(rec))
    fireEvent.change(screen.getByLabelText('メモ'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(props.onUpdate).toHaveBeenCalledWith(rec.id, { note: '' })
  })

  it('反証: 読めないメモは内容を出さず、時刻を変えても note を送らない', () => {
    const rec = record({ canReadNote: false, note: undefined })
    const props = setup(editTarget(rec))
    expect(screen.getByText(/本人のみ閲覧可/)).toBeVisible()
    expect(screen.queryByRole('textbox', { name: 'メモ' })).toBeNull()
    fireEvent.change(screen.getByLabelText('終了'), {
      target: { value: '660' },
    })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    const patch = vi.mocked(props.onUpdate).mock.calls[0]?.[1] ?? {}
    expect(patch).toEqual({ endMinute: 660 })
    expect(Object.hasOwn(patch, 'note')).toBe(false)
  })

  it('自分自身の時間帯は重なりに数えない', () => {
    const rec = record()
    setup(editTarget(rec), { records: [rec] })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled()
  })

  it('削除は確認を挟む（1回押しただけでは消さない）', () => {
    const rec = record()
    const props = setup(editTarget(rec))
    fireEvent.click(screen.getByRole('button', { name: '削除' }))
    expect(props.onDelete).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '本当に削除する' }))
    expect(props.onDelete).toHaveBeenCalledWith(rec.id)
  })

  it('代理入力された枠は、入力した人を示す', () => {
    setup(editTarget(record({ enteredAsProxy: true, enteredByName: '田中' })))
    expect(screen.getByText('代理入力: 田中さん')).toBeVisible()
  })

  it('反証: 読み取り専用では保存も削除もできず、入力は無効', () => {
    const props = setup(editTarget(record()), { canEdit: false })
    expect(screen.queryByRole('button', { name: '保存' })).toBeNull()
    expect(screen.queryByRole('button', { name: '削除' })).toBeNull()
    expect(screen.getByLabelText('開始')).toBeDisabled()
    expect(screen.getByLabelText('日付')).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '閉じる' }))
    expect(props.onClose).toHaveBeenCalled()
    expect(props.onUpdate).not.toHaveBeenCalled()
  })
})
