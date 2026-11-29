import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface PageHeaderProps {
  title: ReactNode
  /** 画面の役割を1〜2文で。操作手順の長文は書かない */
  description?: ReactNode
  /** タイトルの右隣に並べる小さな要素（状態バッジ等） */
  titleAddon?: ReactNode
  /** 右端に並べる操作（年度セレクタ・主要ボタン等） */
  actions?: ReactNode
  className?: string
}

/**
 * 全画面共通のページ見出し。見出しの大きさ・説明文の位置・操作の並びを揃える
 * （画面ごとに`text-xl`/`text-2xl`やアイコンの有無がばらついていたのを統一）
 */
export function PageHeader({
  title,
  description,
  titleAddon,
  actions,
  className,
}: PageHeaderProps) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-start justify-between gap-x-4 gap-y-2',
        className,
      )}
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-bold">{title}</h1>
          {titleAddon}
        </div>
        {description && (
          <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  )
}
