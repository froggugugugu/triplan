import { db, type Executor } from './client.js'
import { monthlyCloseEvents } from './schema.js'

/**
 * 締め済み月の集合をmonthly_close_eventsから導出する（P1-b月次締めハードロック）。
 * 月ごとにoccurredAt昇順の末尾イベントがcloseなら締め済み（クライアント側
 * actuals-storeの導出と同一セマンティクス）。
 *
 * ルート（assignments・projects）と日次の作業記録の再集計の両方が使うため、
 * どちらにも依存しないdb配下に置く（ルート同士の循環を避ける）
 */
export async function getClosedMonths(
  executor: Executor = db,
): Promise<Set<string>> {
  const events = await executor
    .select()
    .from(monthlyCloseEvents)
    .orderBy(monthlyCloseEvents.occurredAt)
  const latestAction = new Map<string, string>()
  for (const e of events) {
    latestAction.set(e.month, e.action)
  }
  const closed = new Set<string>()
  for (const [month, action] of latestAction) {
    if (action === 'close') closed.add(month)
  }
  return closed
}
