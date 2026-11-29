import { Info, type LucideIcon } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import { cn } from '@/lib/utils'
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '@/shared/components/ui/hover-card'

interface InfoTipProps {
  /** アイコンのアクセシブルネーム（例: 「キーボードショートカット」） */
  label: string
  children: ReactNode
  icon?: LucideIcon
  className?: string
  contentClassName?: string
}

/**
 * 補足説明をアイコンに畳む。カーソルを合わせる・フォーカスする・押す、のいずれでも開く。
 * 画面に常時出すと行が折り返してレイアウトを崩す長さの説明（操作のコツ・計算の根拠など）に使う。
 * 「これが無いと操作できない」案内はアイコンに隠さず、画面に短く書く
 */
export function InfoTip({
  label,
  children,
  icon: Icon = Info,
  className,
  contentClassName,
}: InfoTipProps) {
  const [open, setOpen] = useState(false)
  const contentId = useId()
  return (
    <HoverCard open={open} onOpenChange={setOpen} openDelay={150}>
      <HoverCardTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-expanded={open}
          // 開いている間は本文を説明として関連付け、読み上げで内容まで届くようにする
          aria-describedby={open ? contentId : undefined}
          // ホバーできない環境（タッチ）でも開けるようにする。トグルにすると
          // 「ホバーで開いた直後に押して閉じてしまう」ため、押したら常に開く
          // （閉じるのはカーソルを外す・フォーカスを外す・Escape）
          onClick={() => setOpen(true)}
          className={cn(
            'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
            className,
          )}
        >
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </HoverCardTrigger>
      <HoverCardContent
        id={contentId}
        align="start"
        className={cn(
          'w-80 text-xs leading-relaxed text-muted-foreground',
          contentClassName,
        )}
      >
        {children}
      </HoverCardContent>
    </HoverCard>
  )
}
