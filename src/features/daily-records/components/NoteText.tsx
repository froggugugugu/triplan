import { cn } from '@/lib/utils'
import { splitNoteLinks } from '../utils/note-links'

interface NoteTextProps {
  note: string
  className?: string
}

/**
 * メモの本文。改行を保ち、http/https の URL だけをリンクにする。
 * 本文は React のテキストとして描く（HTML として解釈しない）
 */
export function NoteText({ note, className }: NoteTextProps) {
  const segments = splitNoteLinks(note)
  return (
    <p className={cn('whitespace-pre-wrap break-words', className)}>
      {segments.map((segment, index) =>
        segment.type === 'link' ? (
          <a
            // biome-ignore lint/suspicious/noArrayIndexKey: 区間は本文から決定論的に並び、並べ替えも挿入も起きない
            key={index}
            href={segment.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline underline-offset-2"
          >
            {segment.text}
          </a>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: 同上
          <span key={index}>{segment.text}</span>
        ),
      )}
    </p>
  )
}
