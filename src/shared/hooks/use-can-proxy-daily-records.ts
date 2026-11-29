import { hasPermission } from '@/shared/types/auth'
import { useAuthStore } from '@/stores'

/**
 * 日次の作業記録で、他人の枠を代理入力できるか（担当者の切替を出すか）の判定。
 *
 * 本機能は postgres モード専用（D12）のため、local モードでは常に false。
 * postgres モードは `daily-records:proxy`（admin・manager）を持つときだけ true で、
 * 未ログインはフェイルクローズ。認可の実体はサーバー（本人判定と権限）。
 */
export function useCanProxyDailyRecords(): boolean {
  const currentUser = useAuthStore((s) => s.currentUser)
  const isPostgres =
    (import.meta.env.VITE_STORAGE_MODE ?? 'local') === 'postgres'

  if (!isPostgres || !currentUser) return false
  return hasPermission(currentUser.role, 'daily-records:proxy')
}
