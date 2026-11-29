import { NavLink } from 'react-router-dom'
import { cn } from '@/lib/utils'

interface TabNavProps {
  /** タブ列のアクセシブルネーム（例: 「プロジェクトの画面」） */
  ariaLabel: string
  tabs: readonly { to: string; label: string }[]
  className?: string
}

/**
 * 画面を切り替えるタブ列（URLが変わるリンク）。プロジェクトのワークスペースと
 * マイワークで同じ見た目・同じ操作にするための共通部品。
 * 現在地の判定はパスだけで行う（クエリの違いは無視される）
 */
export function TabNav({ ariaLabel, tabs, className }: TabNavProps) {
  return (
    <nav aria-label={ariaLabel} className={cn('flex gap-1', className)}>
      {tabs.map(({ to, label }) => (
        <NavLink
          key={to}
          to={to}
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
  )
}
