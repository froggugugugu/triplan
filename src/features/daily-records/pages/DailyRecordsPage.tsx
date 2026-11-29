import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { InfoTip } from '@/shared/components/InfoTip'
import { MyWorkTabs } from '@/shared/components/MyWorkTabs'
import { PageHeader } from '@/shared/components/PageHeader'
import { Button } from '@/shared/components/ui/button'
import { Card, CardContent } from '@/shared/components/ui/card'
import { Combobox } from '@/shared/components/ui/combobox'
import { Input } from '@/shared/components/ui/input'
import { useCanProxyDailyRecords } from '@/shared/hooks/use-can-proxy-daily-records'
import type { DailyRecord, DailyRecordPatch } from '@/shared/types/daily-record'
import {
  isActualDate,
  toAbsoluteRange,
  toManMonthsFromMinutes,
} from '@/shared/utils/daily-record-utils'
import {
  useActualsStore,
  useAssignmentStore,
  useAuthStore,
  useBudgetStore,
  useMembersStore,
  useProjectsStore,
} from '@/stores'
import { useDailyRecordStore } from '@/stores/daily-record-store'
import { DiaryView } from '../components/DiaryView'
import {
  MonthSummaryCard,
  type MonthSummaryRow,
} from '../components/MonthSummaryCard'
import {
  type PaletteProject,
  ProjectPalette,
} from '../components/ProjectPalette'
import {
  type RecordDialogTarget,
  RecordEditDialog,
} from '../components/RecordEditDialog'
import { TimelineGrid } from '../components/TimelineGrid'
import {
  addMonths,
  formatMonthLabel,
  monthOf,
  summarizeMonth,
} from '../utils/month-summary'
import {
  buildProjectColorMap,
  UNCLASSIFIED_COLOR_CLASS,
} from '../utils/record-colors'
import {
  addDays,
  defaultNewRange,
  formatDayLabel,
  formatDuration,
  isDateOnly,
  listDays,
  startOfWeek,
  toRecordSpan,
} from '../utils/record-time'
import type { MinuteRange } from '../utils/timeline-layout'

type ViewMode = 'week' | 'day' | 'diary'

const VIEW_LABELS: Record<ViewMode, string> = {
  day: '日',
  week: '週',
  diary: '日記',
}

function parseView(value: string | null): ViewMode {
  return value === 'day' || value === 'diary' ? value : 'week'
}

/** ブラウザの現地の今日（サーバーの基準日が届くまでの仮の値） */
function localToday(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

/**
 * 作業記録（マイワークのタブ）。postgres モード専用。
 *
 * 自分の1日を、予定表のように時間軸へ並べて記録する。先の日付に置いた枠は「予定」で、
 * その日が過ぎると「実績」になり、案件ごとの月次実績へ自動で集計される。
 * 1人の時間は同時に2つへ使えないので、枠は重ねられない。
 */
export function DailyRecordsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const currentUser = useAuthStore((s) => s.currentUser)
  const canProxy = useCanProxyDailyRecords()

  const projects = useProjectsStore((s) => s.projects)
  const loadProjects = useProjectsStore((s) => s.loadProjects)
  const assignments = useAssignmentStore((s) => s.assignments)
  const loadAssignments = useAssignmentStore((s) => s.loadAssignments)
  const members = useMembersStore((s) => s.members)
  const loadMembers = useMembersStore((s) => s.loadMembers)
  const loadActualsData = useActualsStore((s) => s.loadActualsData)
  const monthlyCloseEvents = useActualsStore((s) => s.monthlyCloseEvents)
  const isMonthClosedInStore = useActualsStore((s) => s.isMonthClosed)
  const loadBudgetData = useBudgetStore((s) => s.loadBudgetData)
  const hoursPerDay = useBudgetStore((s) => s.hoursPerDay)
  const workdaysPerMonth = useBudgetStore((s) => s.workdaysPerMonth)

  const allRecords = useDailyRecordStore((s) => s.records)
  const asOf = useDailyRecordStore((s) => s.asOf)
  const loadedRange = useDailyRecordStore((s) => s.range)
  const loadRange = useDailyRecordStore((s) => s.loadRange)
  const createRecord = useDailyRecordStore((s) => s.createRecord)
  const updateRecord = useDailyRecordStore((s) => s.updateRecord)
  const deleteRecord = useDailyRecordStore((s) => s.deleteRecord)

  useEffect(() => {
    loadProjects()
    loadAssignments()
    loadMembers()
    loadActualsData()
    // 人月換算（1日の時間×1か月の日数）に使う
    loadBudgetData()
  }, [
    loadProjects,
    loadAssignments,
    loadMembers,
    loadActualsData,
    loadBudgetData,
  ])

  // ── 表示する担当者・日付・表示の単位（URL のクエリで持つ。リロード・共有で同じ画面になる）
  const ownMemberId = currentUser?.memberId ?? null
  const requestedMemberId = searchParams.get('memberId')
  const memberId = requestedMemberId || ownMemberId
  const isSelf = memberId !== null && memberId === ownMemberId
  const canEdit = memberId !== null && (isSelf || canProxy)

  const [fallbackToday] = useState(localToday)
  const today = asOf ?? fallbackToday
  const dateParam = searchParams.get('date')
  const date = isDateOnly(dateParam) ? dateParam : today
  const view = parseView(searchParams.get('view'))

  const days = useMemo(() => {
    if (view === 'day') return [date]
    if (view === 'diary') return monthOf(date).days
    return listDays(startOfWeek(date), 7)
  }, [view, date])
  const from = days[0] ?? date
  const to = days.at(-1) ?? date

  const updateQuery = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(searchParams)
      for (const [key, value] of Object.entries(patch)) {
        if (value === null) next.delete(key)
        else next.set(key, value)
      }
      setSearchParams(next, { replace: true })
    },
    [searchParams, setSearchParams],
  )

  useEffect(() => {
    if (memberId) void loadRange({ memberId, from, to })
  }, [memberId, from, to, loadRange])

  // 読み込み済みの担当者×期間が表示中のものと一致するときだけ枠を出す。期間を切り替えた直後や
  // 読み込みに失敗したときに、前の期間の枠で集計や重なりの判定をしないため
  const isRangeLoaded =
    loadedRange !== null &&
    loadedRange.memberId === memberId &&
    loadedRange.from === from &&
    loadedRange.to === to
  const records = useMemo(
    () =>
      isRangeLoaded ? allRecords.filter((r) => r.memberId === memberId) : [],
    [allRecords, memberId, isRangeLoaded],
  )

  // ── 案件（名前・色・パレット）
  const rootProjects = useMemo(
    () =>
      projects
        .filter((p) => p.level === 0)
        .sort((a, b) => a.code.localeCompare(b.code)),
    [projects],
  )
  const projectById = useMemo(
    () => new Map(rootProjects.map((p) => [p.id, p])),
    [rootProjects],
  )
  const projectLabel = useCallback(
    (projectId: string | null) => {
      if (projectId === null) return '未分類'
      const project = projectById.get(projectId)
      return project ? `${project.code} ${project.name}` : '（削除された案件）'
    },
    [projectById],
  )
  /** すぐ使う案件: アサインのある案件と、表示中の期間に記録した案件（コード順） */
  const quickProjectIds = useMemo(() => {
    const ids = new Set<string>()
    for (const a of assignments) {
      if (a.memberId === memberId) ids.add(a.projectId)
    }
    for (const r of records) {
      if (r.projectId) ids.add(r.projectId)
    }
    return rootProjects.filter((p) => ids.has(p.id)).map((p) => p.id)
  }, [assignments, records, rootProjects, memberId])
  const colorMap = useMemo(
    () => buildProjectColorMap(quickProjectIds),
    [quickProjectIds],
  )
  const projectColorClass = useCallback(
    (projectId: string | null) =>
      projectId === null
        ? UNCLASSIFIED_COLOR_CLASS
        : (colorMap.get(projectId) ?? 'bg-accent'),
    [colorMap],
  )
  const paletteProjects = useMemo<PaletteProject[]>(
    () =>
      quickProjectIds.map((id) => ({
        id,
        label: projectLabel(id),
        colorClass: projectColorClass(id),
      })),
    [quickProjectIds, projectLabel, projectColorClass],
  )
  const allProjectOptions = useMemo(
    () => rootProjects.map((p) => ({ id: p.id, label: `${p.code} ${p.name}` })),
    [rootProjects],
  )
  const otherProjects = useMemo(() => {
    const quick = new Set(quickProjectIds)
    return allProjectOptions.filter((p) => !quick.has(p.id))
  }, [allProjectOptions, quickProjectIds])

  // 締めイベントが変わったら判定し直す（isMonthClosed 自体は参照が変わらない）
  // biome-ignore lint/correctness/useExhaustiveDependencies: monthlyCloseEvents の変化を再計算のきっかけにする
  const isMonthClosed = useCallback(
    (month: string) => isMonthClosedInStore(month),
    [isMonthClosedInStore, monthlyCloseEvents],
  )
  const isDayClosed = useCallback(
    (day: string) => isMonthClosed(day.slice(0, 7)),
    [isMonthClosed],
  )

  // ── 作成・変更
  const [dialogTarget, setDialogTarget] = useState<RecordDialogTarget | null>(
    null,
  )
  const [pendingRange, setPendingRange] = useState<MinuteRange | null>(null)
  const [notice, setNotice] = useState('')

  const occupied = useMemo(
    () => records.map((r) => toAbsoluteRange(r)),
    [records],
  )

  const openCreate = (range: MinuteRange, projectId: string | null) => {
    setPendingRange(range)
    setDialogTarget({
      record: null,
      initial: { ...toRecordSpan(range), projectId },
    })
  }

  /** パレットのクリック・見出しの「追加」: その日の既定の時間帯で作成を始める */
  const startCreateOn = (day: string, projectId: string | null) => {
    if (isDayClosed(day)) {
      setNotice(`${day.slice(0, 7)}は締め済みのため追加できません`)
      return
    }
    const range = defaultNewRange(day, occupied)
    if (!range) {
      setNotice(`${formatDayLabel(day)}には空いている時間がありません`)
      return
    }
    setNotice('')
    openCreate(range, projectId)
  }

  const handleChangeRange = (record: DailyRecord, range: MinuteRange) => {
    const span = toRecordSpan(range)
    const patch: DailyRecordPatch = {}
    if (span.workDate !== record.workDate) patch.workDate = span.workDate
    if (span.startMinute !== record.startMinute) {
      patch.startMinute = span.startMinute
    }
    if (span.endMinute !== record.endMinute) patch.endMinute = span.endMinute
    if (Object.keys(patch).length > 0) void updateRecord(record.id, patch)
  }

  const closeDialog = () => {
    setDialogTarget(null)
    setPendingRange(null)
  }

  /** パレットから作るときの日: 日表示ならその日、週表示なら今日（週に含まれなければ週の初日） */
  const focusDay = view === 'day' || !days.includes(today) ? from : today

  const unclassifiedActual = useMemo(() => {
    const list = records.filter(
      (r) => r.projectId === null && isActualDate(r.workDate, today),
    )
    return {
      count: list.length,
      minutes: list.reduce((sum, r) => sum + (r.endMinute - r.startMinute), 0),
    }
  }, [records, today])

  // ── 日記ビュー: 月の案件別サマリー
  const month = date.slice(0, 7)
  const monthSummary = useMemo(
    () => summarizeMonth(records, month, today),
    [records, month, today],
  )
  const summaryRows = useMemo<MonthSummaryRow[]>(() => {
    const settings = { hoursPerDay, workdaysPerMonth }
    const planByProject = new Map<string, number>()
    for (const a of assignments) {
      if (a.memberId !== memberId) continue
      const value = a.monthlyValues[month]
      if (value === undefined) continue
      planByProject.set(
        a.projectId,
        (planByProject.get(a.projectId) ?? 0) + value,
      )
    }
    const ids = new Set([...monthSummary.projects.keys()])
    for (const [projectId, value] of planByProject) {
      if (value > 0) ids.add(projectId)
    }
    return [...ids]
      .map((projectId) => {
        const minutes = monthSummary.projects.get(projectId)
        const plan = planByProject.get(projectId)
        return {
          projectId,
          label: projectLabel(projectId),
          colorClass: projectColorClass(projectId),
          actualMinutes: minutes?.actualMinutes ?? 0,
          scheduledMinutes: minutes?.scheduledMinutes ?? 0,
          actualManMonths: toManMonthsFromMinutes(
            minutes?.actualMinutes ?? 0,
            settings,
          ),
          planManMonths:
            plan === undefined ? null : Math.round(plan * 100) / 100,
        }
      })
      .sort((a, b) => a.label.localeCompare(b.label))
  }, [
    assignments,
    memberId,
    month,
    monthSummary,
    hoursPerDay,
    workdaysPerMonth,
    projectLabel,
    projectColorClass,
  ])

  const memberOptions = useMemo(
    () =>
      members
        .filter((m) => m.isActive || m.id === memberId)
        .sort((a, b) => a.name.localeCompare(b.name, 'ja'))
        .map((m) => ({ value: m.id, label: m.name })),
    [members, memberId],
  )
  const memberName = members.find((m) => m.id === memberId)?.name

  const header = (
    <>
      <MyWorkTabs />
      <PageHeader
        title="作業記録"
        description={
          isSelf || !memberName
            ? '自分の1日を時間軸に並べて記録します。'
            : `${memberName}さんの作業記録です。`
        }
        titleAddon={
          <InfoTip label="作業記録の使い方">
            空いている時間をドラッグすると枠ができ、案件を選べます。上の案件の札をドラッグして落としても作れます。枠はドラッグで移動、上下の端で伸び縮みします。同じ時間に2つの枠は置けません。今日より先の枠は「予定」で、その日が過ぎると実績として月次実績へ集計されます。過ぎた日の枠を直しても、月を締めるまでは月次実績へすぐ反映されます。「日記」では月ごとに案件別の時間と日々のメモを読み返せます。メモは本人だけが読めます。
          </InfoTip>
        }
        actions={
          canProxy ? (
            <Combobox
              value={memberId ?? ''}
              onValueChange={(value) =>
                updateQuery({
                  memberId: value && value !== ownMemberId ? value : null,
                })
              }
              options={memberOptions}
              placeholder="担当者を選択"
              searchPlaceholder="担当者名で検索"
              emptyMessage="担当者が見つかりません"
              className="w-48"
              aria-label="表示する担当者"
            />
          ) : undefined
        }
      />
    </>
  )

  if (!memberId) {
    return (
      <div className="space-y-4">
        {header}
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground text-sm">
            {canProxy ? (
              <p>
                右上で担当者を選ぶと、その人の作業記録を表示・代理入力できます。
              </p>
            ) : (
              <>
                <p>
                  ログインユーザーに担当者が紐づいていないため、作業記録を表示できません。
                </p>
                <p className="mt-1">
                  管理者にユーザー管理画面での担当者の紐づけを依頼してください
                </p>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    )
  }

  const step = view === 'day' ? 1 : 7
  const unitLabel = view === 'day' ? '日' : view === 'diary' ? '月' : '週'
  const shiftDate = (direction: 1 | -1) =>
    view === 'diary'
      ? addMonths(date, direction)
      : addDays(date, direction * step)
  const openRecord = (record: DailyRecord) =>
    setDialogTarget({
      record,
      initial: {
        workDate: record.workDate,
        startMinute: record.startMinute,
        endMinute: record.endMinute,
        projectId: record.projectId,
      },
    })

  return (
    <div className="space-y-4">
      {header}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => updateQuery({ date: null })}
          >
            今日
          </Button>
          <div className="flex">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`前の${unitLabel}`}
              onClick={() => updateQuery({ date: shiftDate(-1) })}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`次の${unitLabel}`}
              onClick={() => updateQuery({ date: shiftDate(1) })}
            >
              <ChevronRight className="h-4 w-4" aria-hidden />
            </Button>
          </div>
          <Input
            type="date"
            value={date}
            aria-label="表示する日付"
            className="h-8 w-40"
            onChange={(event) => {
              if (isDateOnly(event.target.value)) {
                updateQuery({ date: event.target.value })
              }
            }}
          />
          <p className="text-sm text-muted-foreground">
            {view === 'day'
              ? formatDayLabel(date)
              : view === 'diary'
                ? formatMonthLabel(month)
                : `${formatDayLabel(from)} 〜 ${formatDayLabel(to)}`}
          </p>
        </div>
        <fieldset className="flex rounded-md border border-border p-0.5">
          <legend className="sr-only">表示の単位</legend>
          {(['day', 'week', 'diary'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={view === mode}
              onClick={() =>
                updateQuery({ view: mode === 'week' ? null : mode })
              }
              className={cn(
                'rounded px-3 py-1 text-sm focus-visible:outline-2 focus-visible:outline-ring',
                view === mode
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {VIEW_LABELS[mode]}
            </button>
          ))}
        </fieldset>
      </div>

      {view === 'diary' ? null : canEdit ? (
        <ProjectPalette
          projects={paletteProjects}
          otherProjects={otherProjects}
          unclassifiedColorClass={UNCLASSIFIED_COLOR_CLASS}
          onPick={(projectId) => startCreateOn(focusDay, projectId)}
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          他の担当者の作業記録は、時間と案件だけを読み取り専用で表示します。
        </p>
      )}

      {notice && (
        <p className="text-sm text-muted-foreground" role="status">
          {notice}
        </p>
      )}
      {view !== 'diary' && unclassifiedActual.count > 0 && (
        <p className="text-sm text-muted-foreground" role="status">
          表示中の期間に、未分類の実績が{unclassifiedActual.count}件（
          {formatDuration(unclassifiedActual.minutes)}
          ）あります。案件を選ぶと月次実績に入ります。{' '}
          <button
            type="button"
            className="underline underline-offset-2 hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => updateQuery({ view: 'diary' })}
          >
            月全体は日記で確認
          </button>
        </p>
      )}

      {view === 'diary' ? (
        <>
          <MonthSummaryCard
            monthLabel={formatMonthLabel(month)}
            rows={summaryRows}
            unclassified={monthSummary.unclassified}
            total={monthSummary.total}
            totalManMonths={
              summaryRows.reduce(
                (sum, row) => sum + Math.round(row.actualManMonths * 100),
                0,
              ) / 100
            }
            recordedDays={monthSummary.recordedDays}
            closed={isMonthClosed(month)}
          />
          {!isSelf && (
            <p className="text-sm text-muted-foreground">
              メモは本人だけが読めるため、ここには表示されません。
            </p>
          )}
          {!isRangeLoaded && (
            <p className="text-sm text-muted-foreground" role="status">
              読み込み中…
            </p>
          )}
          <DiaryView
            days={days}
            records={records}
            asOf={today}
            projectLabel={projectLabel}
            projectColorClass={projectColorClass}
            onOpenDay={(day) => updateQuery({ date: day, view: 'day' })}
            onOpenRecord={openRecord}
          />
        </>
      ) : (
        <TimelineGrid
          days={days}
          records={records}
          asOf={today}
          canEdit={canEdit}
          isDayClosed={isDayClosed}
          projectLabel={projectLabel}
          projectColorClass={projectColorClass}
          pendingRange={pendingRange}
          onCreateRange={(range) => openCreate(range, null)}
          onChangeRange={handleChangeRange}
          onOpenRecord={openRecord}
          onDropProject={(projectId, range) =>
            void createRecord({ memberId, projectId, ...toRecordSpan(range) })
          }
          onAddForDay={(day) => startCreateOn(day, null)}
        />
      )}

      <RecordEditDialog
        target={dialogTarget}
        memberId={memberId}
        records={records}
        quickProjects={paletteProjects}
        allProjects={allProjectOptions}
        canEdit={canEdit}
        isMonthClosed={isMonthClosed}
        onCreate={(input) => void createRecord(input)}
        onUpdate={(id, patch) => void updateRecord(id, patch)}
        onDelete={(id) => void deleteRecord(id)}
        onClose={closeDialog}
      />
    </div>
  )
}
