import { TabNav } from '@/shared/components/TabNav'

/**
 * マイワーク（担当者本人の画面）のタブ定義。並びは本人の1日の流れ順:
 * 自分の配分を確かめる → 今日の作業を記録する → 担当タスクを見る
 */
export const MY_WORK_TABS: { to: string; label: string }[] = [
  { to: '/my-work', label: 'アサイン' },
  { to: '/daily-records', label: '作業記録' },
  { to: '/my-tasks', label: '担当タスク' },
]

/** マイワーク配下のパスか（サイドバーの現在地表示に使う） */
export function isMyWorkPath(pathname: string): boolean {
  return MY_WORK_TABS.some(({ to }) => pathname === to)
}

/** マイワークの各画面の最上部に置くタブ列 */
export function MyWorkTabs() {
  return (
    <div className="border-b border-border">
      <TabNav ariaLabel="マイワークの画面" tabs={MY_WORK_TABS} />
    </div>
  )
}
