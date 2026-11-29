import { NavLink } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { Combobox } from '@/shared/components/ui/combobox'
import { useCanViewFinancials } from '@/shared/hooks/use-financial-visibility'

/** プロジェクト単位の画面（ワークスペース）のタブ定義。並びは業務の流れ順 */
export const PROJECT_WORKSPACE_TABS: {
  to: string
  label: string
  financial?: boolean
}[] = [
  { to: '/project-summary', label: 'サマリー' },
  // 見積はWBSより前の作業（引合・提案）
  { to: '/estimates', label: '見積', financial: true },
  { to: '/wbs', label: 'WBS' },
  { to: '/schedule', label: 'スケジュール' },
  { to: '/assignment', label: 'アサイン' },
]

/** ワークスペース配下のパスか（サイドバーの現在地表示に使う。設定画面も含む） */
export function isProjectWorkspacePath(pathname: string): boolean {
  return (
    PROJECT_WORKSPACE_TABS.some(({ to }) => pathname === to) ||
    pathname.startsWith('/wbs-settings/') ||
    pathname.startsWith('/schedule-settings/')
  )
}

interface ProjectWorkspaceBarProps {
  projects: readonly {
    id: string
    code: string
    name: string
    confidence?: string | null
  }[]
  selectedProjectId: string
  onProjectChange: (projectId: string) => void
  /** ガイドツアーがセレクタを指すためのid（画面ごとに異なる） */
  selectorTourId?: string
}

/**
 * プロジェクト単位の5画面の最上部に置く共通バー。
 * 左で「どのプロジェクトか」を選び、右のタブで「何を見るか」を切り替える。
 * 選んだプロジェクトはタブを移っても引き継がれる（`useProjectSelection`）
 */
export function ProjectWorkspaceBar({
  projects,
  selectedProjectId,
  onProjectChange,
  selectorTourId,
}: ProjectWorkspaceBarProps) {
  const canViewFinancials = useCanViewFinancials()
  const tabs = PROJECT_WORKSPACE_TABS.filter(
    ({ financial }) => !financial || canViewFinancials,
  )
  const query = selectedProjectId
    ? `?projectId=${encodeURIComponent(selectedProjectId)}`
    : ''

  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-2 border-b border-border">
      <div data-tour={selectorTourId} className="pb-2">
        <Combobox
          value={selectedProjectId}
          onValueChange={onProjectChange}
          options={projects.map((p) => ({
            value: p.id,
            label: `${p.code} - ${p.name}（${p.confidence ?? '未設定'}）`,
          }))}
          placeholder="プロジェクトを選択してください"
          searchPlaceholder="コード・名称で検索"
          emptyMessage="プロジェクトがありません"
          className="w-[360px] max-w-full"
        />
      </div>
      <nav aria-label="プロジェクトの画面" className="flex gap-1">
        {tabs.map(({ to, label }) => (
          <NavLink
            key={to}
            to={`${to}${query}`}
            className={({ isActive }) =>
              cn(
                '-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors',
                isActive
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )
            }
          >
            {label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
