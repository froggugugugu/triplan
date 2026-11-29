import { Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/shared/components/ui/button'
import { Combobox } from '@/shared/components/ui/combobox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/shared/components/ui/dialog'
import { Input } from '@/shared/components/ui/input'
import { Label } from '@/shared/components/ui/label'
import { Textarea } from '@/shared/components/ui/textarea'
import {
  type DailyRecord,
  type DailyRecordInput,
  type DailyRecordPatch,
  MINUTES_PER_DAY,
  NOTE_MAX_LENGTH,
  RECORD_SNAP_MINUTES,
} from '@/shared/types/daily-record'
import {
  findOverlappingRecord,
  getRecordMonths,
  type RecordSpan,
} from '@/shared/utils/daily-record-utils'
import {
  formatDayLabel,
  formatDuration,
  formatMinute,
  isDateOnly,
} from '../utils/record-time'
import { NoteText } from './NoteText'

/** 未分類を表す選択肢の値（Combobox は空文字を「未選択」として扱うため別の値にする） */
const UNCLASSIFIED = '__unclassified__'

export interface RecordDialogTarget {
  /** 変更する枠。新しく作るときは null */
  record: DailyRecord | null
  /** 開いたときの時間帯と案件 */
  initial: RecordSpan & { projectId: string | null }
}

interface RecordEditDialogProps {
  /** null なら閉じている */
  target: RecordDialogTarget | null
  memberId: string
  /** 表示中の枠（重なりの確認に使う） */
  records: readonly DailyRecord[]
  /** すぐ選べる案件（アサインのある案件など） */
  quickProjects: readonly { id: string; label: string }[]
  /** 選べる全案件 */
  allProjects: readonly { id: string; label: string }[]
  /** 変更できるか（本人 or 代理入力の権限者）。できなければ読むだけ */
  canEdit: boolean
  isMonthClosed: (month: string) => boolean
  onCreate: (input: DailyRecordInput) => void
  onUpdate: (id: string, patch: DailyRecordPatch) => void
  onDelete: (id: string) => void
  onClose: () => void
}

const selectClass =
  'h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60'

/**
 * 作業記録の作成・変更。時間軸のドラッグと同じことを、項目の入力でもできる（キーボードだけで完結する）。
 *
 * - 新しく作るときは、案件の札を押すだけでその時間帯の枠ができる
 * - 他の枠と重なる時間・締め済みの月は保存できない（理由を出す）
 * - メモは本人と、そのメモを書いた人だけが読める。読めないメモは内容を出さず、変更もできない
 */
export function RecordEditDialog({
  target,
  memberId,
  records,
  quickProjects,
  allProjects,
  canEdit,
  isMonthClosed,
  onCreate,
  onUpdate,
  onDelete,
  onClose,
}: RecordEditDialogProps) {
  const record = target?.record ?? null
  const [workDate, setWorkDate] = useState('')
  const [startMinute, setStartMinute] = useState(0)
  const [endMinute, setEndMinute] = useState(RECORD_SNAP_MINUTES)
  const [projectId, setProjectId] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  // 開くたびに、対象の内容で入力を作り直す
  useEffect(() => {
    if (!target) return
    setWorkDate(target.initial.workDate)
    setStartMinute(target.initial.startMinute)
    setEndMinute(target.initial.endMinute)
    setProjectId(target.initial.projectId)
    setNote(target.record?.note ?? '')
    setConfirmingDelete(false)
  }, [target])

  const noteReadable = record === null || record.canReadNote
  const span: RecordSpan = { workDate, startMinute, endMinute }
  const dateValid = isDateOnly(workDate)

  const startOptions = useMemo(
    () =>
      Array.from(
        { length: MINUTES_PER_DAY / RECORD_SNAP_MINUTES },
        (_, i) => i * RECORD_SNAP_MINUTES,
      ),
    [],
  )
  const endOptions = useMemo(() => {
    const options: number[] = []
    for (
      let minute = startMinute + RECORD_SNAP_MINUTES;
      minute <= startMinute + MINUTES_PER_DAY;
      minute += RECORD_SNAP_MINUTES
    ) {
      options.push(minute)
    }
    // 1日を超える長い枠を開いたときも、今の終了を選択肢に残す
    if (endMinute > startMinute && !options.includes(endMinute)) {
      options.push(endMinute)
    }
    return options
  }, [startMinute, endMinute])

  const overlapping = dateValid
    ? findOverlappingRecord(
        { ...span, memberId, ...(record ? { id: record.id } : {}) },
        records,
      )
    : null
  const closedMonth = dateValid
    ? ([...getRecordMonths(span), ...(record ? getRecordMonths(record) : [])]
        .sort()
        .find((month) => isMonthClosed(month)) ?? null)
    : null

  let problem: string | null = null
  if (!dateValid) problem = '日付を正しく入力してください'
  else if (endMinute <= startMinute) problem = '終了は開始より後にしてください'
  else if (closedMonth) problem = `${closedMonth}は締め済みのため変更できません`
  else if (overlapping) {
    problem = `他の作業記録（${formatDayLabel(overlapping.workDate)} ${formatMinute(overlapping.startMinute)}〜${formatMinute(overlapping.endMinute, { asEnd: true })}）と時間が重なっています`
  }
  const canSave = canEdit && problem === null

  const projectOptions = useMemo(() => {
    const quickIds = new Set(quickProjects.map((p) => p.id))
    return [
      {
        label: 'よく使う',
        options: [
          { value: UNCLASSIFIED, label: '未分類（あとで案件を決める）' },
          ...quickProjects.map((p) => ({ value: p.id, label: p.label })),
        ],
      },
      {
        label: 'すべての案件',
        options: allProjects
          .filter((p) => !quickIds.has(p.id))
          .map((p) => ({ value: p.id, label: p.label })),
      },
    ].filter((group) => group.options.length > 0)
  }, [quickProjects, allProjects])

  const handleStartChange = (next: number) => {
    // 開始を動かしたら、長さを保って終了も動かす
    const length = Math.max(RECORD_SNAP_MINUTES, endMinute - startMinute)
    setStartMinute(next)
    setEndMinute(next + length)
  }

  const save = (overrideProjectId?: string | null) => {
    if (!canSave) return
    const nextProjectId =
      overrideProjectId === undefined ? projectId : overrideProjectId
    if (record === null) {
      onCreate({
        memberId,
        projectId: nextProjectId,
        workDate,
        startMinute,
        endMinute,
        ...(note.trim() ? { note } : {}),
      })
    } else {
      const patch: DailyRecordPatch = {}
      if (nextProjectId !== record.projectId) patch.projectId = nextProjectId
      if (workDate !== record.workDate) patch.workDate = workDate
      if (startMinute !== record.startMinute) patch.startMinute = startMinute
      if (endMinute !== record.endMinute) patch.endMinute = endMinute
      // 読めないメモは送らない（サーバーは、書けない人が送った note を内容にかかわらず拒否する）
      if (noteReadable && note !== (record.note ?? '')) patch.note = note
      if (Object.keys(patch).length > 0) onUpdate(record.id, patch)
    }
    onClose()
  }

  const title = record === null ? '作業記録を追加' : '作業記録'
  const summary = dateValid
    ? `${formatDayLabel(workDate)} ${formatMinute(startMinute)}〜${formatMinute(endMinute, { asEnd: true })}（${formatDuration(Math.max(0, endMinute - startMinute))}）`
    : ''

  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{summary}</DialogDescription>
        </DialogHeader>

        {record === null && canEdit && quickProjects.length > 0 && (
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">
              案件を選ぶと、この時間帯で追加します
            </legend>
            <div className="flex flex-wrap gap-2">
              {quickProjects.map((p) => (
                <Button
                  key={p.id}
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!canSave}
                  onClick={() => save(p.id)}
                >
                  {p.label}
                </Button>
              ))}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={!canSave}
                onClick={() => save(null)}
              >
                未分類で追加
              </Button>
            </div>
          </fieldset>
        )}

        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="record-date">日付</Label>
            <Input
              id="record-date"
              type="date"
              value={workDate}
              disabled={!canEdit}
              onChange={(event) => setWorkDate(event.target.value)}
              className="w-44"
            />
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="grid gap-1.5">
              <Label htmlFor="record-start">開始</Label>
              <select
                id="record-start"
                className={selectClass}
                value={startMinute}
                disabled={!canEdit}
                onChange={(event) =>
                  handleStartChange(Number(event.target.value))
                }
              >
                {startOptions.map((minute) => (
                  <option key={minute} value={minute}>
                    {formatMinute(minute)}
                  </option>
                ))}
              </select>
            </div>
            <span className="pb-2 text-muted-foreground" aria-hidden>
              〜
            </span>
            <div className="grid gap-1.5">
              <Label htmlFor="record-end">終了</Label>
              <select
                id="record-end"
                className={selectClass}
                value={endMinute}
                disabled={!canEdit}
                onChange={(event) => setEndMinute(Number(event.target.value))}
              >
                {endOptions.map((minute) => (
                  <option key={minute} value={minute}>
                    {formatMinute(minute, { asEnd: true })}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label>案件</Label>
            <Combobox
              value={projectId ?? UNCLASSIFIED}
              onValueChange={(value) =>
                setProjectId(
                  value === UNCLASSIFIED || value === '' ? null : value,
                )
              }
              groups={projectOptions}
              placeholder="案件を選択"
              searchPlaceholder="案件名・コードで検索"
              emptyMessage="案件が見つかりません"
              disabled={!canEdit}
              aria-label="案件"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="record-note">メモ</Label>
            {noteReadable ? (
              canEdit ? (
                <Textarea
                  id="record-note"
                  value={note}
                  maxLength={NOTE_MAX_LENGTH}
                  rows={4}
                  placeholder="やったこと・気づいたこと（本人だけが読めます）"
                  onChange={(event) => setNote(event.target.value)}
                />
              ) : note ? (
                <NoteText note={note} className="text-sm" />
              ) : (
                <p className="text-sm text-muted-foreground">
                  メモはありません
                </p>
              )
            ) : (
              <p
                id="record-note"
                className="rounded-md border border-dashed border-border px-3 py-2 text-sm text-muted-foreground"
              >
                本人のみ閲覧可（メモの有無・内容は表示されません）
              </p>
            )}
          </div>
          {record?.enteredAsProxy && (
            <p className="text-xs text-muted-foreground">
              代理入力: {record.enteredByName ?? '不明'}さん
            </p>
          )}
          {problem && (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          )}
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          <div>
            {record !== null &&
              canEdit &&
              (confirmingDelete ? (
                <Button
                  type="button"
                  variant="destructive"
                  disabled={closedMonth !== null}
                  onClick={() => {
                    onDelete(record.id)
                    onClose()
                  }}
                >
                  本当に削除する
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={closedMonth !== null}
                  onClick={() => setConfirmingDelete(true)}
                >
                  <Trash2 className="mr-1 h-4 w-4" aria-hidden />
                  削除
                </Button>
              ))}
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {canEdit ? 'キャンセル' : '閉じる'}
            </Button>
            {canEdit && (
              <Button type="button" disabled={!canSave} onClick={() => save()}>
                {record === null ? '追加' : '保存'}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
