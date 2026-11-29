import { and, eq, gte, lte, ne, sql } from 'drizzle-orm'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import {
  DailyRecordInputSchema,
  DailyRecordNoteSchema,
} from '@/shared/types/daily-record'
import { DateOnlySchema } from '@/shared/types/date-only'
import {
  getRecordMonths,
  type RecordSpan,
  splitRecordByDay,
  toAbsoluteRange,
} from '@/shared/utils/daily-record-utils'
import { diffChangedFields } from '../../audit/diff.js'
import { recordAudit } from '../../audit/record.js'
import type { AuthenticatedUser } from '../../auth/plugin.js'
import { hasPermission, type Role } from '../../auth/rbac.js'
import { getViewerMemberId } from '../../auth/viewer-member.js'
import { getAsOf, getTimeZone } from '../../daily-records/clock.js'
import {
  canWriteNote,
  type NoteViewer,
  redactChangesForAudit,
  redactRowForAudit,
  toViewerRecord,
} from '../../daily-records/note-visibility.js'
import {
  loadReconcileContext,
  lockMember,
  MAX_RECORD_SPAN_DAYS,
  type ReconcileDiff,
  reconcileMemberMonths,
} from '../../daily-records/reconcile.js'
import { ensureReconciledForRead } from '../../daily-records/scheduler.js'
import { db, type Tx } from '../../db/client.js'
import {
  type DailyRecordRow,
  dailyRecordManagedMonths,
  dailyRecords,
  members,
  projects,
  users,
} from '../../db/schema.js'
import {
  getPgErrorCode,
  INVALID_EXPECTED_UPDATED_AT,
  OVERLAP_ERROR_MESSAGE,
  parseExpectedUpdatedAt,
  withDbErrorHandling,
} from '../crud-factory.js'
import { normalizeProjectRow } from './projects.js'

/**
 * 日次の作業記録（/api/dailyRecords。設計 ARCH §5.3・§12）。
 *
 * 汎用CRUDファクトリを使わない専用ルート。理由:
 * - 書ける人が権限（data:write）ではなく「本人 or 代理入力の権限」で決まる
 *   （partner・viewerも自分の枠は書ける）
 * - メモは利用者ごとに見え方が違う（列秘匿）
 * - 書込みと月次実績への再集計・監査証跡を1トランザクションにまとめる
 *
 * 同じ担当者の枠は時間が重ならない（D20）。ここでの事前検証（409）と、DBの排他制約
 * （23P01→409）の2段で守る。
 */

/** 一覧で取れる期間の上限（日数。週・月表示に十分で、全件取得による過大な応答を防ぐ） */
const MAX_RANGE_DAYS = 62

const MonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)

const ListQuerySchema = z.object({
  memberId: z.guid(),
  from: DateOnlySchema,
  to: DateOnlySchema,
})

/**
 * 部分更新の入力。`DailyRecordInputSchema` は項目をまたぐ検証（終了>開始など）を持つため、
 * ここでは形だけを見て、更新前の行と合わせた全体を `DailyRecordInputSchema` で検証し直す
 */
const PatchSchema = z
  .object({
    memberId: z.guid(),
    projectId: z.guid().nullable(),
    workDate: DateOnlySchema,
    startMinute: z.number().int(),
    endMinute: z.number().int(),
    note: DailyRecordNoteSchema,
  })
  .partial()

/** トランザクションの中から、決まったHTTP応答で中断するための例外 */
class HttpError extends Error {
  readonly statusCode: number
  constructor(statusCode: number, message: string) {
    super(message)
    this.statusCode = statusCode
  }
}

interface WriteOutcome {
  record: DailyRecordRow | null
  diff: ReconcileDiff
}

function isProxyAllowed(user: AuthenticatedUser): boolean {
  return hasPermission(user.role as Role, 'daily-records:proxy')
}

/** メモの正規化。空文字は「メモなし」として null で持つ */
function normalizeNote(note: string | null | undefined): string | null {
  return note === undefined || note === null || note === '' ? null : note
}

/** 絶対軸（1970-01-01の0時からの分）での開始・終了。排他制約の式と同じ */
const ABS_START = sql`((${dailyRecords.workDate} - DATE '1970-01-01')::bigint * 1440 + ${dailyRecords.startMinute})`
const ABS_END = sql`((${dailyRecords.workDate} - DATE '1970-01-01')::bigint * 1440 + ${dailyRecords.endMinute})`

/** 期間 [from, to]（両端を含む日付）にかかる枠の条件 */
function overlapsDateRange(from: string, to: string) {
  return and(
    lte(dailyRecords.workDate, to),
    // 1枠は最長31日。開始日の下限を付けて、索引で読む範囲を期間の前後に絞る
    sql`${dailyRecords.workDate} >= ${from}::date - ${MAX_RECORD_SPAN_DAYS}::integer`,
    sql`${dailyRecords.workDate} + ((${dailyRecords.endMinute} - 1) / 1440) >= ${from}::date`,
  )
}

async function resolveViewer(user: AuthenticatedUser): Promise<NoteViewer> {
  return { userId: user.id, memberId: await getViewerMemberId(user.id) }
}

/** 最後に書いた人の表示名（usersの名前。見つからなければメール） */
async function resolveActorName(
  tx: Tx,
  user: AuthenticatedUser,
): Promise<string> {
  const [row] = await tx
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, user.id))
    .limit(1)
  return row?.name || user.email
}

/** 本人でも代理入力の権限者でもなければ403 */
function assertCanWrite(
  user: AuthenticatedUser,
  viewer: NoteViewer,
  memberId: string,
): void {
  if (viewer.memberId === memberId) return
  if (isProxyAllowed(user)) return
  throw new HttpError(403, '他の担当者の作業記録は変更できません')
}

/** 枠が触れる暦月のどれかが締め済みなら400 */
function assertNotClosed(
  closedMonths: ReadonlySet<string>,
  spans: readonly RecordSpan[],
): void {
  const months = new Set<string>()
  for (const span of spans) {
    for (const month of getRecordMonths(span)) months.add(month)
  }
  for (const month of [...months].sort()) {
    if (closedMonths.has(month)) {
      throw new HttpError(400, `${month}は締め済みのため変更できません`)
    }
  }
}

/** 案件は存在し、案件そのもの（level 0）であること。タスクは選べない */
async function assertProjectSelectable(
  tx: Tx,
  projectId: string | null,
): Promise<void> {
  if (projectId === null) return
  const [project] = await tx
    .select({ level: projects.level })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1)
  if (!project) throw new HttpError(400, '指定した案件が見つかりません')
  if (project.level !== 0) {
    throw new HttpError(
      400,
      '作業記録に選べるのは案件だけです（タスクは選べません）',
    )
  }
}

/** 同じ担当者の他の枠と時間が重なれば409 */
async function assertNoOverlap(
  tx: Tx,
  candidate: RecordSpan & { memberId: string },
  excludeId?: string,
): Promise<void> {
  const range = toAbsoluteRange(candidate)
  const conditions = [
    eq(dailyRecords.memberId, candidate.memberId),
    sql`${ABS_START} < ${range.end}`,
    sql`${ABS_END} > ${range.start}`,
  ]
  if (excludeId) conditions.push(ne(dailyRecords.id, excludeId))
  const [hit] = await tx
    .select({ id: dailyRecords.id })
    .from(dailyRecords)
    .where(and(...conditions))
    .limit(1)
  if (hit) throw new HttpError(409, OVERLAP_ERROR_MESSAGE)
}

/**
 * 書込みを1トランザクションで実行し、中断の例外とDBの制約違反をHTTP応答へ写す。
 *
 * 想定外のエラーをそのまま投げない。Drizzle のクエリエラーは文面に SQL の引数
 * （＝メモの本文）を含むため、既定のエラーハンドラへ渡すと 500 の応答とログに
 * メモが出てしまう。ここで受け、原因の種類（エラーコード）だけを記録して固定の文言を返す
 */
async function runWrite(
  reply: FastifyReply,
  run: (tx: Tx) => Promise<WriteOutcome>,
): Promise<WriteOutcome | undefined> {
  try {
    return await withDbErrorHandling(reply, () => db.transaction(run))
  } catch (error) {
    if (error instanceof HttpError) {
      reply.code(error.statusCode).send({ error: error.message })
      return undefined
    }
    reply.log.error(
      {
        errorName: error instanceof Error ? error.name : typeof error,
        pgCode: getPgErrorCode(error) ?? null,
      },
      '[daily-records] 作業記録の書込みに失敗しました',
    )
    reply.code(500).send({ error: '作業記録を保存できませんでした' })
    return undefined
  }
}

function toWriteResult(outcome: WriteOutcome, viewer: NoteViewer) {
  return {
    record: outcome.record ? toViewerRecord(outcome.record, viewer) : null,
    assignments: outcome.diff.assignments,
    removedAssignmentIds: outcome.diff.removedAssignmentIds,
    projects: outcome.diff.projects.map((p) => normalizeProjectRow(p)),
    managedMonths: outcome.diff.managedMonths,
  }
}

export default async function dailyRecordsRoutes(fastify: FastifyInstance) {
  fastify.get(
    '/api/dailyRecords',
    { preHandler: [fastify.authenticate] },
    async (req, reply) => {
      if (!req.user) return reply.code(401).send({ error: '認証が必要です' })
      const parsed = ListQuerySchema.safeParse(req.query)
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues })
      }
      const { memberId, from, to } = parsed.data
      const days =
        Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1
      if (days < 1) {
        return reply
          .code(400)
          .send({ error: '期間の終了は開始以降にしてください' })
      }
      if (days > MAX_RANGE_DAYS) {
        return reply.code(400).send({
          error: `一度に取得できる期間は${MAX_RANGE_DAYS}日までです`,
        })
      }

      // 日付が変わっていれば、予定から実績へ変わった分を月次実績へ反映してから返す
      await ensureReconciledForRead(req.log)
      const viewer = await resolveViewer(req.user)
      const rows = await db
        .select()
        .from(dailyRecords)
        .where(
          and(eq(dailyRecords.memberId, memberId), overlapsDateRange(from, to)),
        )
        .orderBy(dailyRecords.workDate, dailyRecords.startMinute)
      return reply.send({
        asOf: getAsOf(),
        timeZone: getTimeZone(),
        records: rows.map((row) => toViewerRecord(row, viewer)),
      })
    },
  )

  // 日次が実績キーを所有している担当者×月（月次実績・アサインの入力制限に使う）
  fastify.get(
    '/api/dailyRecords/managed-months',
    { preHandler: [fastify.authenticate] },
    async (req, reply) => {
      const parsed = z
        .object({ from: MonthSchema, to: MonthSchema })
        .safeParse(req.query)
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues })
      }
      await ensureReconciledForRead(req.log)
      const rows = await db
        .select({
          memberId: dailyRecordManagedMonths.memberId,
          month: dailyRecordManagedMonths.month,
        })
        .from(dailyRecordManagedMonths)
        .where(
          and(
            gte(dailyRecordManagedMonths.month, parsed.data.from),
            lte(dailyRecordManagedMonths.month, parsed.data.to),
          ),
        )
        .orderBy(
          dailyRecordManagedMonths.memberId,
          dailyRecordManagedMonths.month,
        )
      return reply.send(rows)
    },
  )

  // 実績になった未分類の枠の集計（締め前の警告用。メモ・案件は含まない）
  fastify.get(
    '/api/dailyRecords/unclassified-summary',
    { preHandler: [fastify.authenticate] },
    async (req, reply) => {
      const parsed = z.object({ month: MonthSchema }).safeParse(req.query)
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues })
      }
      const { month } = parsed.data
      const [year, mon] = month.split('-').map(Number)
      const lastDay = new Date(Date.UTC(year ?? 1970, mon ?? 1, 0))
        .toISOString()
        .slice(0, 10)
      const asOf = getAsOf()
      const rows = await db
        .select({
          memberId: dailyRecords.memberId,
          workDate: dailyRecords.workDate,
          startMinute: dailyRecords.startMinute,
          endMinute: dailyRecords.endMinute,
        })
        .from(dailyRecords)
        .where(
          and(
            sql`${dailyRecords.projectId} IS NULL`,
            overlapsDateRange(`${month}-01`, lastDay),
          ),
        )
      const summary = new Map<string, { count: number; minutes: number }>()
      for (const row of rows) {
        let minutes = 0
        for (const piece of splitRecordByDay(row)) {
          if (piece.date.startsWith(`${month}-`) && piece.date < asOf) {
            minutes += piece.minutes
          }
        }
        if (minutes === 0) continue
        const entry = summary.get(row.memberId) ?? { count: 0, minutes: 0 }
        entry.count += 1
        entry.minutes += minutes
        summary.set(row.memberId, entry)
      }
      return reply.send(
        [...summary.entries()]
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([memberId, entry]) => ({ memberId, ...entry })),
      )
    },
  )

  fastify.post(
    '/api/dailyRecords',
    { preHandler: [fastify.authenticate] },
    async (req, reply) => {
      const user = req.user
      if (!user) return reply.code(401).send({ error: '認証が必要です' })
      const parsed = DailyRecordInputSchema.safeParse(req.body)
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues })
      }
      const input = parsed.data
      // クライアント生成id（楽観的更新の仮idをそのまま確定idにする）
      const rawId = (req.body as Record<string, unknown> | null)?.id
      let clientId: string | undefined
      if (rawId !== undefined) {
        const idResult = z.guid().safeParse(rawId)
        if (!idResult.success) {
          return reply.code(400).send({ error: 'idの形式が不正です' })
        }
        clientId = idResult.data
      }

      const viewer = await resolveViewer(user)
      const outcome = await runWrite(reply, async (tx) => {
        assertCanWrite(user, viewer, input.memberId)
        await lockMember(tx, input.memberId)

        const [member] = await tx
          .select({ id: members.id })
          .from(members)
          .where(eq(members.id, input.memberId))
          .limit(1)
        if (!member) throw new HttpError(400, '指定した担当者が見つかりません')
        await assertProjectSelectable(tx, input.projectId)

        const ctx = await loadReconcileContext(tx, getAsOf(), user)
        assertNotClosed(ctx.closedMonths, [input])
        await assertNoOverlap(tx, input)

        const note = normalizeNote(input.note)
        const [record] = await tx
          .insert(dailyRecords)
          .values({
            ...(clientId ? { id: clientId } : {}),
            memberId: input.memberId,
            projectId: input.projectId,
            workDate: input.workDate,
            startMinute: input.startMinute,
            endMinute: input.endMinute,
            note,
            noteAuthorUserId: note === null ? null : user.id,
            enteredByUserId: user.id,
            enteredByName: await resolveActorName(tx, user),
            enteredAsProxy: viewer.memberId !== input.memberId,
          })
          .returning()
        if (!record) throw new HttpError(500, '作成に失敗しました')

        await recordAudit(tx, user, [
          { entity: 'dailyRecords', entityId: record.id, action: 'create' },
        ])
        const diff = await reconcileMemberMonths(
          tx,
          record.memberId,
          getRecordMonths(record),
          ctx,
        )
        return { record, diff }
      })
      if (!outcome) return
      return reply.code(201).send(toWriteResult(outcome, viewer))
    },
  )

  fastify.patch<{ Params: { id: string } }>(
    '/api/dailyRecords/:id',
    { preHandler: [fastify.authenticate] },
    async (req, reply) => {
      const user = req.user
      if (!user) return reply.code(401).send({ error: '認証が必要です' })
      const idResult = z.guid().safeParse(req.params.id)
      if (!idResult.success) {
        return reply.code(404).send({ error: '対象が見つかりません' })
      }
      const id = idResult.data
      const parsed = PatchSchema.safeParse(req.body)
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues })
      }
      const sent = (req.body ?? {}) as Record<string, unknown>
      const patch = parsed.data
      const expectedUpdatedAt = parseExpectedUpdatedAt(req.headers)
      if (expectedUpdatedAt === INVALID_EXPECTED_UPDATED_AT) {
        return reply
          .code(400)
          .send({ error: 'X-Expected-Updated-Atの形式が不正です' })
      }

      const viewer = await resolveViewer(user)
      const outcome = await runWrite(reply, async (tx) => {
        // ロックを取る前に担当者を知る必要があるため一度読み、ロック後に読み直す
        const [peek] = await tx
          .select({ memberId: dailyRecords.memberId })
          .from(dailyRecords)
          .where(eq(dailyRecords.id, id))
          .limit(1)
        if (!peek) throw new HttpError(404, '対象が見つかりません')
        assertCanWrite(user, viewer, peek.memberId)
        await lockMember(tx, peek.memberId)

        const [existing] = await tx
          .select()
          .from(dailyRecords)
          .where(eq(dailyRecords.id, id))
          .limit(1)
        if (!existing) throw new HttpError(404, '対象が見つかりません')

        if (
          patch.memberId !== undefined &&
          patch.memberId !== existing.memberId
        ) {
          throw new HttpError(
            400,
            '作業記録の担当者は変更できません（削除して作り直してください）',
          )
        }
        if (
          expectedUpdatedAt !== undefined &&
          // どちらもDate（ミリ秒）になっているので、そのまま比べられる
          existing.updatedAt.getTime() !== expectedUpdatedAt.getTime()
        ) {
          throw new HttpError(
            412,
            '他のユーザーが先に更新しました。最新の内容を読み込み直してください',
          )
        }

        const noteSent = Object.hasOwn(sent, 'note')
        const nextNote = noteSent ? normalizeNote(patch.note) : existing.note
        const merged = DailyRecordInputSchema.safeParse({
          memberId: existing.memberId,
          projectId: Object.hasOwn(sent, 'projectId')
            ? patch.projectId
            : existing.projectId,
          workDate: patch.workDate ?? existing.workDate,
          startMinute: patch.startMinute ?? existing.startMinute,
          endMinute: patch.endMinute ?? existing.endMinute,
        })
        if (!merged.success) {
          throw new HttpError(
            400,
            merged.error.issues[0]?.message ?? '入力が正しくありません',
          )
        }
        const next = merged.data

        if (next.projectId !== existing.projectId) {
          await assertProjectSelectable(tx, next.projectId)
        }
        const ctx = await loadReconcileContext(tx, getAsOf(), user)
        assertNotClosed(ctx.closedMonths, [existing, next])

        // メモを書けない人が note を送ってきたら、内容にかかわらず拒否する。
        // 「今のメモと同じなら通す」にすると、送った文字列がメモと一致するかを
        // 応答の違い（200／403）で確かめられてしまう
        if (noteSent && !canWriteNote(existing, viewer)) {
          throw new HttpError(403, 'このメモは本人だけが変更できます')
        }
        const noteChanged = nextNote !== normalizeNote(existing.note)
        await assertNoOverlap(tx, next, id)

        const values = {
          projectId: next.projectId,
          workDate: next.workDate,
          startMinute: next.startMinute,
          endMinute: next.endMinute,
          ...(noteChanged
            ? {
                note: nextNote,
                noteAuthorUserId: nextNote === null ? null : user.id,
              }
            : {}),
        }
        const [record] = await tx
          .update(dailyRecords)
          .set({
            ...values,
            enteredByUserId: user.id,
            enteredByName: await resolveActorName(tx, user),
            enteredAsProxy: viewer.memberId !== existing.memberId,
            updatedAt: clockSafeNow(existing.updatedAt),
          })
          .where(eq(dailyRecords.id, id))
          .returning()
        if (!record) throw new HttpError(404, '対象が見つかりません')

        const changes = diffChangedFields(existing, values)
        if (changes) {
          await recordAudit(tx, user, [
            {
              entity: 'dailyRecords',
              entityId: id,
              action: 'update',
              changes: redactChangesForAudit(changes),
            },
          ])
        }
        const months = new Set([
          ...getRecordMonths(existing),
          ...getRecordMonths(record),
        ])
        const diff = await reconcileMemberMonths(
          tx,
          record.memberId,
          months,
          ctx,
        )
        return { record, diff }
      })
      if (!outcome) return
      return reply.send(toWriteResult(outcome, viewer))
    },
  )

  fastify.delete<{ Params: { id: string } }>(
    '/api/dailyRecords/:id',
    { preHandler: [fastify.authenticate] },
    async (req, reply) => {
      const user = req.user
      if (!user) return reply.code(401).send({ error: '認証が必要です' })
      const idResult = z.guid().safeParse(req.params.id)
      if (!idResult.success) {
        return reply.code(404).send({ error: '対象が見つかりません' })
      }
      const id = idResult.data

      const viewer = await resolveViewer(user)
      const outcome = await runWrite(reply, async (tx) => {
        const [peek] = await tx
          .select({ memberId: dailyRecords.memberId })
          .from(dailyRecords)
          .where(eq(dailyRecords.id, id))
          .limit(1)
        if (!peek) throw new HttpError(404, '対象が見つかりません')
        assertCanWrite(user, viewer, peek.memberId)
        await lockMember(tx, peek.memberId)

        const [existing] = await tx
          .select()
          .from(dailyRecords)
          .where(eq(dailyRecords.id, id))
          .limit(1)
        if (!existing) throw new HttpError(404, '対象が見つかりません')

        const ctx = await loadReconcileContext(tx, getAsOf(), user)
        assertNotClosed(ctx.closedMonths, [existing])

        await tx.delete(dailyRecords).where(eq(dailyRecords.id, id))
        await recordAudit(tx, user, [
          {
            entity: 'dailyRecords',
            entityId: id,
            action: 'delete',
            changes: redactRowForAudit(existing),
          },
        ])
        const diff = await reconcileMemberMonths(
          tx,
          existing.memberId,
          getRecordMonths(existing),
          ctx,
        )
        return { record: null, diff }
      })
      if (!outcome) return
      return reply.send(toWriteResult(outcome, viewer))
    },
  )
}

/**
 * 更新時刻。必ず更新前より後ろへ進める（同じミリ秒の中で2回更新されても、
 * 楽観ロックの期待値が前回と同じ値にならないようにする）
 */
function clockSafeNow(previous: Date): Date {
  const now = Date.now()
  return new Date(Math.max(now, previous.getTime() + 1))
}
