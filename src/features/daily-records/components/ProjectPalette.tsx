import { GripVertical } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Combobox } from '@/shared/components/ui/combobox'
import { PROJECT_DRAG_TYPE } from './TimelineGrid'

export interface PaletteProject {
  id: string
  label: string
  colorClass: string
}

interface ProjectPaletteProps {
  /** すぐ使う案件（自分にアサインのある案件と、この期間に記録した案件） */
  projects: readonly PaletteProject[]
  /** 「他の案件」で探せる案件（アサインの無い案件も記録できる） */
  otherProjects: readonly { id: string; label: string }[]
  unclassifiedColorClass: string
  disabled?: boolean
  /** 案件を選んだ（クリック・Enter。未分類は null）。作成のダイアログを開く */
  onPick: (projectId: string | null) => void
}

/**
 * 案件のパレット。札を時間軸へドラッグして落とすと、その位置に1時間の枠ができる。
 * 札はボタンでもあり、クリックや Enter で作成のダイアログが開く（ドラッグできない環境の代替）
 */
export function ProjectPalette({
  projects,
  otherProjects,
  unclassifiedColorClass,
  disabled = false,
  onPick,
}: ProjectPaletteProps) {
  const chips: Array<{ id: string | null; label: string; colorClass: string }> =
    [
      ...projects,
      { id: null, label: '未分類', colorClass: unclassifiedColorClass },
    ]

  return (
    <section
      aria-label="案件のパレット"
      className="flex flex-wrap items-center gap-2"
    >
      <ul className="flex flex-wrap gap-2">
        {chips.map((chip) => (
          <li key={chip.id ?? 'unclassified'}>
            <button
              type="button"
              disabled={disabled}
              draggable={!disabled}
              onDragStart={(event) => {
                event.dataTransfer.setData(PROJECT_DRAG_TYPE, chip.id ?? '')
                event.dataTransfer.effectAllowed = 'copy'
              }}
              onClick={() => onPick(chip.id)}
              className={cn(
                'flex max-w-[16rem] items-center gap-1 rounded border border-foreground/20 px-2 py-1 text-xs text-foreground',
                'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
                'disabled:cursor-not-allowed disabled:opacity-60',
                !disabled && 'cursor-grab hover:shadow-sm',
                chip.colorClass,
              )}
              title={`${chip.label}（ドラッグして時間軸へ。クリックでも追加できます）`}
            >
              <GripVertical
                className="h-3 w-3 shrink-0 opacity-60"
                aria-hidden
              />
              <span className="truncate">{chip.label}</span>
            </button>
          </li>
        ))}
      </ul>
      {otherProjects.length > 0 && (
        <Combobox
          value=""
          onValueChange={(value) => {
            if (value) onPick(value)
          }}
          options={otherProjects.map((p) => ({ value: p.id, label: p.label }))}
          placeholder="他の案件を探す"
          searchPlaceholder="案件名・コードで検索"
          emptyMessage="案件が見つかりません"
          disabled={disabled}
          className="h-8 w-44 text-xs"
          aria-label="他の案件を探して作業記録を追加"
        />
      )}
    </section>
  )
}
