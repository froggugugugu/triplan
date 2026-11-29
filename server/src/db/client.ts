import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { env } from '../env.js'
import * as schema from './schema.js'

const pool = new Pool({ connectionString: env.DATABASE_URL })

// 待機中の接続がDB側から切られたとき（DBの再起動・フェイルオーバーなど）、pgはPoolへ
// 'error'を出す。受け手が無いとプロセスごと落ちるため、記録だけして続ける
// （切れた接続はPoolが捨て、次の問い合わせで張り直す）
pool.on('error', (error) => {
  console.error('[db] 待機中の接続でエラーが発生しました:', error.message)
})

export const db = drizzle(pool, { schema })

export async function closeDb(): Promise<void> {
  await pool.end()
}

/** トランザクション内のクエリ実行子（`db.transaction(async (tx) => …)` の `tx`） */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
/** `db` とトランザクションのどちらでも渡せる実行子 */
export type Executor = typeof db | Tx
