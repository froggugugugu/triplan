import { toast } from '@/shared/hooks/use-toast'

/**
 * 締め済み月の変更を拒否したときのトースト。
 * アサイン（assignment-store）と日次の作業記録（daily-record-store）で同じ文言を出すため共通化する
 */
export function notifyClosedMonth(month: string) {
  toast({
    title: `${month}は締め済みのため変更できません`,
    description: '修正が必要な場合は月次実績画面で締めを解除してください',
    variant: 'destructive',
  })
}
