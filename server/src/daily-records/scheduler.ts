import { sql } from 'drizzle-orm'
import { db } from '../db/client.js'
import { dailyRecordReconcileState } from '../db/schema.js'
import { getAsOf } from './clock.js'
import {
  listOwnedPairs,
  listPairsWithRecordDates,
  reconcilePairs,
} from './reconcile-triggers.js'

/**
 * 日付の変わり目の反映（D15・D19。設計 ARCH §5.4.3）。
 *
 * 枠は計上日の翌日0時に予定から実績へ変わる。書込みが無くても日付が進むだけで月次実績が
 * 変わるため、「どの日付まで反映したか」（`daily_record_reconcile_state.reconciled_as_of`）を
 * DBに持ち、今日まで追いつかせる。
 *
 * - スケジューラ（60秒ごと）とサーバー起動時、および読込時（アサイン・作業記録の一覧など）が
 *   同じ関数を呼ぶ。スケジューラが動かない環境でも、読んだ時点で正しい値になる
 * - 追いつくときは、新しく実績になった枠の担当者×月に加えて、所有している担当者×月を
 *   すべて再集計する（夜間の全件収束。計画変更後の再集計の取りこぼしを翌日までに直す）
 * - 複数プロセスで同時に走っても、advisory lock で1つずつになり、後から来た方は
 *   反映済みの日付を見て何もしない
 */

/** このプロセスが「ここまで反映済み」と確かめた日付。今日なら読込時にDBへ触れない */
let cachedAsOf: string | null = null
/** 同じプロセス内の同時呼び出しを1回にまとめる */
let inFlight: Promise<void> | null = null

/** テスト用: プロセス内のキャッシュを消す */
export function resetReconcileCache(): void {
  cachedAsOf = null
  inFlight = null
  lastReadFailureAt = 0
}

/**
 * `reconciled_as_of` を基準日まで進める。既に進んでいれば何もしない。
 * 再集計した担当者×月の件数を返す
 */
export async function catchUpReconcile(asOf: string): Promise<number> {
  return db.transaction(async (tx) => {
    // 追いつきは同時に1つだけ。待った側は、下の読み直しで反映済みと分かる
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended('daily-records:catch-up', 0))`,
    )
    const [state] = await tx
      .select({ reconciledAsOf: dailyRecordReconcileState.reconciledAsOf })
      .from(dailyRecordReconcileState)
      .limit(1)
    const reconciledAsOf = state?.reconciledAsOf ?? null
    if (reconciledAsOf !== null && reconciledAsOf >= asOf) return 0

    // 担当者×月の再集計は、それぞれ別のトランザクションで確定させる
    // （このトランザクションはロックと「どこまで進んだか」の更新だけを持つ）。
    // 一部が失敗したら例外で抜け、反映済みの日付は進めない（次回、冪等にやり直す）
    const pairs = [
      ...(await listPairsWithRecordDates(db, reconciledAsOf, asOf)),
      ...(await listOwnedPairs(db)),
    ]
    const count = await reconcilePairs(pairs, { asOf })

    await tx
      .insert(dailyRecordReconcileState)
      .values({ id: 1, reconciledAsOf: asOf })
      .onConflictDoUpdate({
        target: dailyRecordReconcileState.id,
        set: { reconciledAsOf: asOf, updatedAt: new Date() },
      })
    return count
  })
}

/**
 * 月次実績を今日の時点まで追いつかせる（読込の前に呼ぶ）。
 * 今日の分を既に確かめていればDBに触れない。`run` はテストで差し替える
 */
export async function ensureReconciledUpTo(
  run: (asOf: string) => Promise<unknown> = catchUpReconcile,
): Promise<void> {
  // 待っている間に日付が変わることがある（前日分の追いつきの最中に0時を越える）。
  // 待った後でもう一度確かめ、今日の分が済むまで繰り返す
  for (let attempt = 0; attempt < 3; attempt++) {
    const asOf = getAsOf()
    if (cachedAsOf === asOf) return
    if (!inFlight) {
      inFlight = (async () => {
        try {
          await run(asOf)
          cachedAsOf = asOf
        } finally {
          inFlight = null
        }
      })()
    }
    await inFlight
  }
}

/** 読込時の追いつきが失敗した後、次に試すまでの間隔 */
const READ_RETRY_INTERVAL_MS = 60_000
let lastReadFailureAt = 0

/**
 * 読込の前の追いつき（一覧・公開API・ダイジェスト・エクスポート用）。失敗しても読込は止めない。
 *
 * 追いつけなかったときは、前回までに反映済みの値をそのまま返す（スケジューラが再試行する）。
 * 失敗が続く間、リクエストのたびに全件をやり直さないよう、次に試すまで間隔を空ける。
 * ログにはエラーの種類だけを残す（クエリエラーの文面は SQL の引数を含むため）
 */
export async function ensureReconciledForRead(
  log?: { error: (details: object, message: string) => void },
  run: (asOf: string) => Promise<unknown> = catchUpReconcile,
): Promise<void> {
  if (cachedAsOf === getAsOf()) return
  if (Date.now() - lastReadFailureAt < READ_RETRY_INTERVAL_MS) return
  try {
    await ensureReconciledUpTo(run)
  } catch (error) {
    lastReadFailureAt = Date.now()
    log?.error(
      { errorName: error instanceof Error ? error.name : typeof error },
      '[daily-records] 読込前の追いつきに失敗しました（反映済みの値を返します）',
    )
  }
}

/**
 * 内蔵スケジューラを始める（実プロセスの起動時だけ。`buildApp()` からは呼ばない）。
 * 起動直後に1回追いつかせ、以後60秒ごとに業務日付を確かめる。止める関数を返す
 */
export function startDailyRecordScheduler(
  log: { error: (details: object, message: string) => void },
  intervalMs = 60_000,
): () => void {
  const tick = () => {
    ensureReconciledUpTo().catch((error: unknown) => {
      // エラーそのものは渡さない（クエリエラーの文面は SQL の引数を含む）
      log.error(
        { errorName: error instanceof Error ? error.name : typeof error },
        '[daily-records] 日付の変わり目の反映に失敗しました',
      )
    })
  }
  tick()
  const timer = setInterval(tick, intervalMs)
  timer.unref()
  return () => clearInterval(timer)
}
