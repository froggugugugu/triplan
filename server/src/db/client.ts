import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { env } from '../env.js'
import * as schema from './schema.js'

const pool = new Pool({ connectionString: env.DATABASE_URL })

export const db = drizzle(pool, { schema })

export async function closeDb(): Promise<void> {
  await pool.end()
}

/** トランザクション内のクエリ実行子（`db.transaction(async (tx) => …)` の `tx`） */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
/** `db` とトランザクションのどちらでも渡せる実行子 */
export type Executor = typeof db | Tx
