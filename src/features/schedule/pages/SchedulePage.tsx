import { Settings } from 'lucide-react'
import { useCallback, useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { InfoTip } from '@/shared/components/InfoTip'
import { PageHeader } from '@/shared/components/PageHeader'
import { ProjectWorkspaceBar } from '@/shared/components/ProjectWorkspaceBar'
import { Button } from '@/shared/components/ui/button'
import { useProjectSelection } from '@/shared/hooks/use-project-selection'
import type { DependencyType } from '@/shared/types/schedule'
import { createDefaultPhaseSettings } from '@/shared/types/schedule'
import { calcPhaseProgress } from '@/shared/utils/task-phase-utils'
import {
  useEffortsStore,
  useProjectsStore,
  useScheduleSettingsStore,
  useScheduleStore,
  useWbsSettingsStore,
} from '@/stores'
import { ScheduleGantt } from '../components/ScheduleGantt'

export function SchedulePage() {
  const navigate = useNavigate()
  const projects = useProjectsStore((s) => s.projects)
  const loadProjects = useProjectsStore((s) => s.loadProjects)
  const scheduleSettingsEntries = useScheduleSettingsStore((s) => s.entries)
  const getScheduleSettings = useScheduleSettingsStore((s) => s.getSettings)
  const reorderPhase = useScheduleSettingsStore((s) => s.reorderPhase)
  const loadSchedule = useScheduleStore((s) => s.loadSchedule)
  const entries = useScheduleStore((s) => s.entries)
  const dependencies = useScheduleStore((s) => s.dependencies)
  const upsertEntry = useScheduleStore((s) => s.upsertEntry)
  const addDependency = useScheduleStore((s) => s.addDependency)
  const deleteDependency = useScheduleStore((s) => s.deleteDependency)
  // ガントバーへWBS進捗をロールアップするための入力
  const efforts = useEffortsStore((s) => s.efforts)
  const loadEfforts = useEffortsStore((s) => s.loadEfforts)
  const wbsSettingsEntries = useWbsSettingsStore((s) => s.entries)
  const getWbsSettings = useWbsSettingsStore((s) => s.getSettings)

  // Filter to top-level projects only (level === 0)
  const topLevelProjects = useMemo(
    () => projects.filter((p) => p.level === 0),
    [projects],
  )

  // 作業中のプロジェクトは5画面で共有する（クエリ → location.state → 直前の選択の順）
  const [selectedProjectId, setSelectedProjectId] =
    useProjectSelection(topLevelProjects)

  // Load data on mount
  useEffect(() => {
    loadProjects()
    loadSchedule()
    loadEfforts()
  }, [loadProjects, loadSchedule, loadEfforts])

  // 案件別の工程設定
  const settings = useMemo(
    () =>
      selectedProjectId
        ? getScheduleSettings(selectedProjectId)
        : createDefaultPhaseSettings(),
    [scheduleSettingsEntries, getScheduleSettings, selectedProjectId],
  )

  // Enabled phases sorted by sortOrder
  const enabledPhases = useMemo(
    () =>
      [...settings.phases]
        .filter((p) => p.enabled)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [settings.phases],
  )

  // Entries and dependencies for selected project
  const projectEntries = useMemo(
    () => entries.filter((e) => e.projectId === selectedProjectId),
    [entries, selectedProjectId],
  )

  /**
   * ガントバーへ描く工程進捗の解決関数。
   * WBSの完了チェックを`Project.phaseKey`経由でロールアップする。
   * 工程にタスクが紐づいていない場合はnull＝進捗を描かない
   */
  const progressOf = useCallback(
    (phaseKey: string) => {
      if (!selectedProjectId) return null
      const columnIds = getWbsSettings(selectedProjectId)
        .effortColumns.filter((column) => column.enabled)
        .map((column) => column.id)
      return calcPhaseProgress(
        selectedProjectId,
        phaseKey,
        projects,
        columnIds,
        efforts,
      )
    },
    // wbsSettingsEntriesはgetWbsSettingsが内部で読む実データ（列設定の変更を反映するため）
    [selectedProjectId, projects, efforts, getWbsSettings, wbsSettingsEntries],
  )

  const projectDependencies = useMemo(
    () => dependencies.filter((d) => d.projectId === selectedProjectId),
    [dependencies, selectedProjectId],
  )

  // 日付変更ハンドラー
  const handleDateChange = useCallback(
    (phaseKey: string, startDate: string, endDate: string) => {
      if (!selectedProjectId) return
      if (startDate && endDate && startDate <= endDate) {
        upsertEntry(selectedProjectId, phaseKey, startDate, endDate)
      }
    },
    [selectedProjectId, upsertEntry],
  )

  // 行並び替えハンドラー
  const handleReorder = useCallback(
    (fromKey: string, toKey: string) => {
      if (!selectedProjectId) return
      reorderPhase(selectedProjectId, fromKey, toKey)
    },
    [selectedProjectId, reorderPhase],
  )

  // 依存関係追加ハンドラー
  const handleAddDependency = useCallback(
    (fromPhaseKey: string, toPhaseKey: string, type: DependencyType) => {
      if (!selectedProjectId) return
      addDependency(selectedProjectId, fromPhaseKey, toPhaseKey, type)
    },
    [selectedProjectId, addDependency],
  )

  // エントリ作成ハンドラー（ダブルクリック時）
  const handleCreateEntry = useCallback(
    (phaseKey: string, startDate: string, endDate: string) => {
      if (!selectedProjectId) return
      upsertEntry(selectedProjectId, phaseKey, startDate, endDate)
    },
    [selectedProjectId, upsertEntry],
  )

  return (
    <div className="space-y-4">
      <ProjectWorkspaceBar
        projects={topLevelProjects}
        selectedProjectId={selectedProjectId}
        onProjectChange={setSelectedProjectId}
        selectorTourId="schedule-project-selector"
      />
      <PageHeader
        title="スケジュール"
        description="工程スケジュールをガントチャートで管理します。"
        titleAddon={
          <InfoTip label="工程バーの作り方">
            タイムライン上、または開始日・終了日のセルをダブルクリックすると工程バーを作成できます。
          </InfoTip>
        }
        actions={
          <Button
            data-tour="schedule-settings"
            variant="outline"
            size="sm"
            disabled={!selectedProjectId}
            onClick={() => navigate(`/schedule-settings/${selectedProjectId}`)}
            title="工程設定"
          >
            <Settings className="h-4 w-4" />
            工程設定
          </Button>
        }
      />

      {!selectedProjectId && (
        <div className="flex items-center justify-center h-64 text-muted-foreground">
          プロジェクトを選択してください
        </div>
      )}

      {selectedProjectId && enabledPhases.length === 0 && (
        <div className="flex items-center justify-center h-64 text-muted-foreground">
          有効な工程がありません。工程設定画面で工程を有効にしてください。
        </div>
      )}

      {selectedProjectId && enabledPhases.length > 0 && (
        <div data-tour="schedule-gantt">
          <ScheduleGantt
            phases={enabledPhases}
            entries={projectEntries}
            dependencies={projectDependencies}
            progressOf={progressOf}
            onDateChange={handleDateChange}
            onReorder={handleReorder}
            onAddDependency={handleAddDependency}
            onDeleteDependency={deleteDependency}
            onCreateEntry={handleCreateEntry}
          />
        </div>
      )}
    </div>
  )
}
