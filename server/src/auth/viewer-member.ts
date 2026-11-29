import { eq } from 'drizzle-orm'
import { db, type Executor } from '../db/client.js'
import { users } from '../db/schema.js'

/**
 * ログイン中の利用者に紐づく担当者（`users.member_id`）を返す。未紐づけ・利用者が無ければnull。
 *
 * アクセストークン（`req.user`）は担当者idを持たないため、「本人かどうか」の判定は
 * 毎リクエストDBを読む（紐づけの付け替えを即時に効かせる）。担当者の希望の閲覧範囲と、
 * 日次の作業記録の本人判定・メモの列秘匿が同じ関数を使う
 */
export async function getViewerMemberId(
  userId: string,
  executor: Executor = db,
): Promise<string | null> {
  const [viewer] = await executor
    .select({ memberId: users.memberId })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
  return viewer?.memberId ?? null
}
