import { expect, type Page } from '@playwright/test'

/**
 * プロジェクトのワークスペース（サマリー／見積／WBS／スケジュール／アサイン）のタブへ移る。
 * ワークスペースの外（ダッシュボード・チーム等）にいるときは、サイドバーの
 * 「ワークスペース」から入ってからタブを押す。
 *
 * タブのhrefは選択中のプロジェクトで`?projectId=...`が付くため、
 * `a[href="/wbs"]`のようなhref完全一致では指定しない
 */
export async function openWorkspaceTab(
  page: Page,
  name: 'サマリー' | '見積' | 'WBS' | 'スケジュール' | 'アサイン',
) {
  const tabs = page.getByRole('navigation', { name: 'プロジェクトの画面' })
  if ((await tabs.count()) === 0) {
    await page.getByRole('link', { name: 'ワークスペース' }).click()
  }
  const tab = tabs.getByRole('link', { name, exact: true })
  await tab.click()
  // 遅延ロード中は遷移前の画面が残る（React Routerのtransition）。そこで操作すると
  // 前の画面のセレクタを触ってしまうため、タブが現在地になるまで待つ
  await expect(tab).toHaveAttribute('aria-current', 'page')
}
