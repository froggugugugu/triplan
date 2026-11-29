import { fileURLToPath } from 'node:url'
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import type { FastifyInstance } from 'fastify'
import { Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/**
 * 日次の作業記録の実Postgres統合テスト（Testcontainers）。
 *
 * CHECK制約・部分unique・排他制約は、モックでは確かめられない。とくに排他制約
 * （同じ担当者の枠は重ならない。D20）はbtree_gist拡張に依るため、実DBで作成できること
 * 自体を確かめる。
 *
 * env.ts がモジュール読み込み時に DATABASE_URL を固定するため、コンテナ起動後に
 * process.env を上書きしてからアプリを動的 import する（full-stack 統合テストと同じ）。
 */
describe('daily records integration (Testcontainers postgres:16-alpine)', () => {
  let container: StartedPostgreSqlContainer
  let pool: Pool
  let app: FastifyInstance

  const MEMBER_A = '00000000-0000-4000-8000-0000000000a1'
  const MEMBER_B = '00000000-0000-4000-8000-0000000000b1'
  const PROJECT = '00000000-0000-4000-8000-0000000000c1'

  /** PostgreSQLのエラーコード（SQLSTATE）を取り出す。成功したらnull */
  async function sqlState(run: () => Promise<unknown>): Promise<string | null> {
    try {
      await run()
      return null
    } catch (error) {
      return (error as { code?: string }).code ?? 'unknown'
    }
  }

  function insertRecord(
    memberId: string,
    workDate: string,
    startMinute: number,
    endMinute: number,
    note: string | null = null,
  ) {
    return pool.query(
      `INSERT INTO daily_records (member_id, work_date, start_minute, end_minute, note)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [memberId, workDate, startMinute, endMinute, note],
    )
  }

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start()
    const connectionString = container.getConnectionUri()
    process.env.DATABASE_URL = connectionString
    process.env.NODE_ENV = 'test'
    process.env.JWT_ACCESS_SECRET = 'integration-test-access-secret-1234567890'
    process.env.JWT_REFRESH_PEPPER =
      'integration-test-refresh-pepper-1234567890'
    process.env.SSO_ENCRYPTION_KEY = 'a'.repeat(64)
    process.env.APP_TIME_ZONE = 'Asia/Tokyo'
    const migrationsFolder = fileURLToPath(
      new URL('../../../drizzle/migrations', import.meta.url),
    )
    const migrationPool = new Pool({ connectionString })
    await migrate(drizzle(migrationPool), { migrationsFolder })
    await migrationPool.end()

    pool = new Pool({ connectionString })
    await pool.query(
      `INSERT INTO members (id, name) VALUES ($1, '担当者A'), ($2, '担当者B')`,
      [MEMBER_A, MEMBER_B],
    )
    await pool.query(
      `INSERT INTO projects (id, code, name, level) VALUES ($1, 'P900', '統合テスト案件', 0)`,
      [PROJECT],
    )

    const { buildApp } = await import('../../app.js')
    app = await buildApp()
    // 基準日を固定する（2026-06-15 12:00 JST。計上日が6/14以前の枠が実績）
    const { clock } = await import('../../daily-records/clock.js')
    clock.now = () => new Date('2026-06-15T03:00:00.000Z')
  }, 120_000)

  afterAll(async () => {
    await app?.close()
    await pool?.end()
    // db/client.ts のシングルトンPoolを閉じてからコンテナを止める
    const { closeDb } = await import('../../db/client.js')
    await closeDb()
    await container?.stop()
  })

  describe('T10: CHECK制約', () => {
    it('15分刻みで、開始が終了より前の枠は入る', async () => {
      expect(
        await sqlState(() => insertRecord(MEMBER_B, '2026-01-05', 540, 600)),
      ).toBeNull()
    })

    it.each([
      ['開始が15分刻みでない', 541, 600],
      ['終了が15分刻みでない', 540, 601],
      ['開始が1425を超える', 1440, 1500],
      ['開始が負', -15, 60],
      ['終了が開始と同じ', 540, 540],
      ['終了が開始より前', 600, 540],
      ['長さが31日を超える', 0, 44655],
    ])('反証: %s枠は拒否する', async (_label, start, end) => {
      expect(
        await sqlState(() => insertRecord(MEMBER_B, '2026-01-06', start, end)),
      ).toBe('23514')
    })

    it('メモは4000字まで入り、4001字は拒否する', async () => {
      expect(
        await sqlState(() =>
          insertRecord(MEMBER_B, '2026-01-07', 0, 15, 'あ'.repeat(4000)),
        ),
      ).toBeNull()
      expect(
        await sqlState(() =>
          insertRecord(MEMBER_B, '2026-01-07', 30, 45, 'あ'.repeat(4001)),
        ),
      ).toBe('23514')
    })

    it('反証: 月の書式が不正な所有行・2行目の集計状態は拒否する', async () => {
      expect(
        await sqlState(() =>
          pool.query(
            `INSERT INTO daily_record_managed_months (member_id, month) VALUES ($1, '2026-13')`,
            [MEMBER_B],
          ),
        ),
      ).toBe('23514')
      expect(
        await sqlState(() =>
          pool.query(
            `INSERT INTO daily_record_reconcile_state (id) VALUES (2)`,
          ),
        ),
      ).toBe('23514')
    })
  })

  describe('T10: 同じ担当者の枠は重ならない（D20・排他制約）', () => {
    it('重なる2つ目の枠は拒否する（23P01）', async () => {
      await insertRecord(MEMBER_A, '2026-11-10', 540, 600)
      expect(
        await sqlState(() => insertRecord(MEMBER_A, '2026-11-10', 570, 630)),
      ).toBe('23P01')
    })

    it('既存の枠をまるごと覆う枠・内側に収まる枠も拒否する', async () => {
      expect(
        await sqlState(() => insertRecord(MEMBER_A, '2026-11-10', 480, 720)),
      ).toBe('23P01')
      expect(
        await sqlState(() => insertRecord(MEMBER_A, '2026-11-10', 555, 570)),
      ).toBe('23P01')
    })

    it('反証: 境界が接するだけの枠は入る（終了＝次の開始）', async () => {
      expect(
        await sqlState(() => insertRecord(MEMBER_A, '2026-11-10', 600, 660)),
      ).toBeNull()
      expect(
        await sqlState(() => insertRecord(MEMBER_A, '2026-11-10', 480, 540)),
      ).toBeNull()
    })

    it('反証: 他の担当者は同じ時間に入れられる（担当者ごとの制約）', async () => {
      expect(
        await sqlState(() => insertRecord(MEMBER_B, '2026-11-10', 540, 600)),
      ).toBeNull()
    })

    it('日をまたぐ枠は、翌日の枠との重なりも拒否する（開始日が違っても比べる）', async () => {
      // 11/12 22:00〜翌2:00
      await insertRecord(MEMBER_A, '2026-11-12', 1320, 1560)
      // 11/13 1:00〜3:00 は重なる
      expect(
        await sqlState(() => insertRecord(MEMBER_A, '2026-11-13', 60, 180)),
      ).toBe('23P01')
      // 11/13 2:00〜3:00 は接するだけ
      expect(
        await sqlState(() => insertRecord(MEMBER_A, '2026-11-13', 120, 180)),
      ).toBeNull()
    })

    it('時刻の更新で重なる位置へ動かすのも拒否し、自分自身の範囲内の変更は通る', async () => {
      const { rows } = await insertRecord(MEMBER_A, '2026-11-20', 540, 600)
      const id = rows[0].id as string
      await insertRecord(MEMBER_A, '2026-11-20', 660, 720)
      expect(
        await sqlState(() =>
          pool.query(
            `UPDATE daily_records SET end_minute = 690 WHERE id = $1`,
            [id],
          ),
        ),
      ).toBe('23P01')
      expect(
        await sqlState(() =>
          pool.query(
            `UPDATE daily_records SET end_minute = 660 WHERE id = $1`,
            [id],
          ),
        ),
      ).toBeNull()
    })
  })

  describe('T10: 部分unique', () => {
    it('同じ案件の下に計画外作業タスクは1つだけ。通常のタスクは何個でも作れる', async () => {
      const insertTask = (code: string, systemKind: string | null) =>
        pool.query(
          `INSERT INTO projects (code, name, level, parent_id, system_kind)
           VALUES ($1, $1, 1, $2, $3)`,
          [code, PROJECT, systemKind],
        )
      expect(
        await sqlState(() => insertTask('P900-90', 'unplanned_work')),
      ).toBeNull()
      expect(
        await sqlState(() => insertTask('P900-91', 'unplanned_work')),
      ).toBe('23505')
      expect(await sqlState(() => insertTask('P900-01', null))).toBeNull()
      expect(await sqlState(() => insertTask('P900-02', null))).toBeNull()
    })

    it('同じ担当者に紐づくユーザーは1人まで。未紐づけは何人でもよい', async () => {
      const insertUser = (email: string, memberId: string | null) =>
        pool.query(
          `INSERT INTO users (email, name, member_id) VALUES ($1, $1, $2)`,
          [email, memberId],
        )
      expect(
        await sqlState(() => insertUser('a1@test.local', MEMBER_A)),
      ).toBeNull()
      expect(await sqlState(() => insertUser('a2@test.local', MEMBER_A))).toBe(
        '23505',
      )
      expect(await sqlState(() => insertUser('n1@test.local', null))).toBeNull()
      expect(await sqlState(() => insertUser('n2@test.local', null))).toBeNull()
    })
  })

  describe('T10: 外部キーの振る舞い', () => {
    it('案件を消しても枠は残り、未分類になる', async () => {
      const project = await pool.query(
        `INSERT INTO projects (code, name, level) VALUES ('P901', '消す案件', 0) RETURNING id`,
      )
      const record = await pool.query(
        `INSERT INTO daily_records (member_id, project_id, work_date, start_minute, end_minute)
         VALUES ($1, $2, '2026-12-01', 540, 600) RETURNING id`,
        [MEMBER_B, project.rows[0].id],
      )
      await pool.query(`DELETE FROM projects WHERE id = $1`, [
        project.rows[0].id,
      ])
      const after = await pool.query(
        `SELECT project_id FROM daily_records WHERE id = $1`,
        [record.rows[0].id],
      )
      expect(after.rows).toEqual([{ project_id: null }])
    })
  })

  describe('T10: マイグレーション先頭の重複検出', () => {
    it('同じ担当者に複数ユーザーが紐づく既存環境では、分かるエラーで止まる（自動で解除しない）', async () => {
      const { readFileSync } = await import('node:fs')
      const sqlFile = readFileSync(
        fileURLToPath(
          new URL(
            '../../../drizzle/migrations/0033_daily_records.sql',
            import.meta.url,
          ),
        ),
        'utf8',
      )
      const guard = sqlFile.split('--> statement-breakpoint')[0] ?? ''
      expect(guard).toContain('DO $$')

      // 重複が無い現状では何も起きない
      expect(await sqlState(() => pool.query(guard))).toBeNull()

      // マイグレーション前の状態（uniqueなし・重複あり）を作って確かめ、元へ戻す
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await client.query('DROP INDEX users_member_id_unique')
        await client.query(
          `INSERT INTO users (email, name, member_id) VALUES ('dup1@test.local', 'd1', $1), ('dup2@test.local', 'd2', $1)`,
          [MEMBER_B],
        )
        let message = ''
        await client.query('SAVEPOINT before_guard')
        try {
          await client.query(guard)
        } catch (error) {
          message = (error as Error).message
        }
        expect(message).toContain('同じ担当者に複数のユーザーが紐づいています')
        expect(message).toContain(MEMBER_B)
      } finally {
        await client.query('ROLLBACK')
        client.release()
      }
    })
  })

  // ───────────────────────── ここから下はアプリ（Drizzle・ルート）を通す ─────────────────────────

  type Role = 'admin' | 'manager' | 'editor' | 'viewer' | 'partner'
  interface Person {
    memberId: string | null
    userId: string
    name: string
    token: string
  }
  let seq = 0

  /** 担当者を1人作る */
  async function makeMember(name = '担当者'): Promise<string> {
    seq += 1
    const { rows } = await pool.query(
      `INSERT INTO members (name) VALUES ($1) RETURNING id`,
      [`${name}${seq}`],
    )
    return rows[0].id as string
  }

  /** 利用者を1人作り、アクセストークンを発行する。linked=true なら担当者も作って紐づける */
  async function makePerson(role: Role, linked = true): Promise<Person> {
    const memberId = linked ? await makeMember(role) : null
    seq += 1
    const name = `${role}利用者${seq}`
    const email = `${role}${seq}@daily.test`
    const { rows } = await pool.query(
      `INSERT INTO users (email, name, role, member_id) VALUES ($1, $2, $3, $4) RETURNING id`,
      [email, name, role, memberId],
    )
    const userId = rows[0].id as string
    const { signAccessToken } = await import('../../auth/jwt.js')
    const token = await signAccessToken({ sub: userId, email, role })
    return { memberId, userId, name, token }
  }

  /** 案件を作る。taskCount > 0 なら直下に通常のタスクを作り、そのidも返す */
  async function makeProject(taskCount = 0) {
    seq += 1
    const code = `Q${String(seq).padStart(3, '0')}`
    const { rows } = await pool.query(
      `INSERT INTO projects (code, name, level) VALUES ($1, $2, 0) RETURNING id`,
      [code, `案件${code}`],
    )
    const projectId = rows[0].id as string
    const taskIds: string[] = []
    for (let i = 1; i <= taskCount; i++) {
      const task = await pool.query(
        `INSERT INTO projects (code, name, level, parent_id) VALUES ($1, $1, 1, $2) RETURNING id`,
        [`${code}-${String(i).padStart(2, '0')}`, projectId],
      )
      taskIds.push(task.rows[0].id as string)
    }
    return { projectId, code, taskIds }
  }

  async function makeAssignment(
    projectId: string,
    taskId: string,
    memberId: string,
    monthlyValues: Record<string, number>,
    actualMonthlyValues: Record<string, number> = {},
  ): Promise<string> {
    const { rows } = await pool.query(
      `INSERT INTO assignments (project_id, task_id, member_id, monthly_values, actual_monthly_values)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [
        projectId,
        taskId,
        memberId,
        JSON.stringify(monthlyValues),
        JSON.stringify(actualMonthlyValues),
      ],
    )
    return rows[0].id as string
  }

  async function insertProjectRecord(
    memberId: string,
    projectId: string | null,
    workDate: string,
    startMinute: number,
    endMinute: number,
  ): Promise<string> {
    const { rows } = await pool.query(
      `INSERT INTO daily_records (member_id, project_id, work_date, start_minute, end_minute)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [memberId, projectId, workDate, startMinute, endMinute],
    )
    return rows[0].id as string
  }

  /** 担当者のアサイン行を id → 実績マップで返す */
  async function actualsOf(memberId: string) {
    const { rows } = await pool.query(
      `SELECT id, task_id, project_id, monthly_values, actual_monthly_values
       FROM assignments WHERE member_id = $1 ORDER BY id`,
      [memberId],
    )
    return rows as Array<{
      id: string
      task_id: string
      project_id: string
      monthly_values: Record<string, number>
      actual_monthly_values: Record<string, number>
    }>
  }

  async function isOwned(memberId: string, month: string): Promise<boolean> {
    const { rows } = await pool.query(
      `SELECT 1 FROM daily_record_managed_months WHERE member_id = $1 AND month = $2`,
      [memberId, month],
    )
    return rows.length > 0
  }

  /** 担当者×月を再集計する（基準日は 2026-06-15 固定。締め済み月はDBから読む） */
  async function reconcile(memberId: string, month: string) {
    const { db } = await import('../../db/client.js')
    const { reconcileMemberMonth, loadReconcileContext } = await import(
      '../../daily-records/reconcile.js'
    )
    return db.transaction(async (tx) =>
      reconcileMemberMonth(
        tx,
        memberId,
        month,
        await loadReconcileContext(tx, '2026-06-15'),
      ),
    )
  }

  async function closeMonth(
    month: string,
    action: 'close' | 'reopen' = 'close',
  ) {
    await pool.query(
      `INSERT INTO monthly_close_events (month, action, occurred_at) VALUES ($1, $2, $3)`,
      [month, action, new Date().toISOString()],
    )
  }

  function api(person: Person) {
    const headers = { authorization: `Bearer ${person.token}` }
    return {
      get: (url: string) => app.inject({ method: 'GET', url, headers }),
      post: (payload: Record<string, unknown>) =>
        app.inject({
          method: 'POST',
          url: '/api/dailyRecords',
          headers,
          payload,
        }),
      patch: (
        id: string,
        payload: Record<string, unknown>,
        extraHeaders: Record<string, string> = {},
      ) =>
        app.inject({
          method: 'PATCH',
          url: `/api/dailyRecords/${id}`,
          headers: { ...headers, ...extraHeaders },
          payload,
        }),
      delete: (id: string) =>
        app.inject({
          method: 'DELETE',
          url: `/api/dailyRecords/${id}`,
          headers: { ...headers, 'content-type': 'application/json' },
        }),
    }
  }

  describe('T12: 計画外作業の受け皿（ensureUnplannedRow）', () => {
    async function ensure(projectId: string, memberId: string) {
      const { db } = await import('../../db/client.js')
      const { ensureUnplannedRow } = await import(
        '../../daily-records/unplanned-task.js'
      )
      return db.transaction((tx) => ensureUnplannedRow(tx, projectId, memberId))
    }

    it('子タスクのある案件: 計画外作業タスクを1つ作り、計画値の無い行を作る', async () => {
      const memberId = await makeMember()
      const { projectId, code } = await makeProject(2)
      const result = await ensure(projectId, memberId)

      expect(result?.createdTask).toMatchObject({
        name: '計画外作業',
        systemKind: 'unplanned_work',
        parentId: projectId,
        level: 1,
        // 既存の子（-01・-02）の次の番号
        code: `${code}-03`,
      })
      expect(result?.createdAssignment).toBe(true)
      expect(result?.assignment).toMatchObject({
        projectId,
        taskId: result?.createdTask?.id,
        memberId,
        monthlyValues: {},
        actualMonthlyValues: {},
      })
    })

    it('2回呼んでもタスクも行も1つ（2回目は何も作らない）', async () => {
      const memberId = await makeMember()
      const { projectId } = await makeProject(1)
      const first = await ensure(projectId, memberId)
      const second = await ensure(projectId, memberId)

      expect(second?.createdTask).toBeNull()
      expect(second?.createdAssignment).toBe(false)
      expect(second?.assignment.id).toBe(first?.assignment.id)
      const tasks = await pool.query(
        `SELECT id FROM projects WHERE parent_id = $1 AND system_kind = 'unplanned_work'`,
        [projectId],
      )
      expect(tasks.rows).toHaveLength(1)
      expect(await actualsOf(memberId)).toHaveLength(1)
    })

    it('子タスクの無い案件: タスクを作らず、案件そのものに行を作る', async () => {
      const memberId = await makeMember()
      const { projectId } = await makeProject(0)
      const result = await ensure(projectId, memberId)

      expect(result?.createdTask).toBeNull()
      expect(result?.assignment).toMatchObject({ projectId, taskId: projectId })
      const children = await pool.query(
        `SELECT id FROM projects WHERE parent_id = $1`,
        [projectId],
      )
      expect(children.rows).toHaveLength(0)
    })

    it('反証: 別の担当者が同時に呼んでも、計画外作業タスクは案件に1つ', async () => {
      const { projectId } = await makeProject(1)
      const memberIds = await Promise.all([
        makeMember(),
        makeMember(),
        makeMember(),
        makeMember(),
      ])
      const results = await Promise.all(
        memberIds.map((memberId) => ensure(projectId, memberId)),
      )
      const taskIds = new Set(results.map((r) => r?.assignment.taskId))
      expect(taskIds.size).toBe(1)
      expect(results.filter((r) => r?.createdTask).length).toBe(1)
      const tasks = await pool.query(
        `SELECT id FROM projects WHERE parent_id = $1 AND system_kind = 'unplanned_work'`,
        [projectId],
      )
      expect(tasks.rows).toHaveLength(1)
    })

    it('反証: タスク（level≠0）や存在しない案件には作らない', async () => {
      const memberId = await makeMember()
      const { taskIds } = await makeProject(1)
      expect(await ensure(taskIds[0] as string, memberId)).toBeNull()
      expect(
        await ensure('00000000-0000-4000-8000-00000000dead', memberId),
      ).toBeNull()
      expect(await actualsOf(memberId)).toHaveLength(0)
    })
  })

  describe('T13: 担当者×月の再集計（reconcileMemberMonth）', () => {
    it('実績の枠を計画値の比で按分して書き、所有を記録する', async () => {
      const memberId = await makeMember()
      const { projectId, taskIds } = await makeProject(2)
      const rowA = await makeAssignment(
        projectId,
        taskIds[0] as string,
        memberId,
        {
          '2026-05': 0.6,
        },
      )
      const rowB = await makeAssignment(
        projectId,
        taskIds[1] as string,
        memberId,
        {
          '2026-05': 0.4,
        },
      )
      // 8時間×2日 = 960分 = 0.10人月（8時間・20日）
      await insertProjectRecord(memberId, projectId, '2026-05-11', 540, 1020)
      await insertProjectRecord(memberId, projectId, '2026-05-12', 540, 1020)

      const diff = await reconcile(memberId, '2026-05')

      const rows = new Map((await actualsOf(memberId)).map((r) => [r.id, r]))
      expect(rows.get(rowA)?.actual_monthly_values).toEqual({ '2026-05': 0.06 })
      expect(rows.get(rowB)?.actual_monthly_values).toEqual({ '2026-05': 0.04 })
      expect(await isOwned(memberId, '2026-05')).toBe(true)
      expect(diff.assignments.map((a) => a.id).sort()).toEqual(
        [rowA, rowB].sort(),
      )
      expect(diff.managedMonths).toEqual([
        { memberId, month: '2026-05', managed: true },
      ])
    })

    it('同じ入力で2回呼ぶと2回目の差分は空（冪等）で、監査証跡も増えない', async () => {
      const memberId = await makeMember()
      const { projectId, taskIds } = await makeProject(1)
      const row = await makeAssignment(
        projectId,
        taskIds[0] as string,
        memberId,
        {
          '2026-05': 0.5,
        },
      )
      await insertProjectRecord(memberId, projectId, '2026-05-11', 540, 1020)
      await reconcile(memberId, '2026-05')
      const countAudit = async () =>
        (
          await pool.query(
            `SELECT count(*)::int AS n FROM audit_logs WHERE entity_id = $1`,
            [row],
          )
        ).rows[0].n as number
      const before = await countAudit()
      expect(before).toBe(1)

      const second = await reconcile(memberId, '2026-05')

      expect(second).toEqual({
        assignments: [],
        removedAssignmentIds: [],
        projects: [],
        managedMonths: [],
      })
      expect(await countAudit()).toBe(before)
    })

    it('予定の枠（計上日が基準日以降）と未分類の枠は実績に数えない', async () => {
      const memberId = await makeMember()
      const { projectId, taskIds } = await makeProject(1)
      const row = await makeAssignment(
        projectId,
        taskIds[0] as string,
        memberId,
        {
          '2026-06': 1,
        },
      )
      // 6/12（実績）8時間、6/15（今日＝予定）8時間、6/11 未分類8時間
      await insertProjectRecord(memberId, projectId, '2026-06-12', 540, 1020)
      await insertProjectRecord(memberId, projectId, '2026-06-15', 540, 1020)
      await insertProjectRecord(memberId, null, '2026-06-11', 540, 1020)

      await reconcile(memberId, '2026-06')

      const [stored] = (await actualsOf(memberId)).filter((r) => r.id === row)
      expect(stored?.actual_monthly_values).toEqual({ '2026-06': 0.05 })
    })

    it('反証: 予定の枠しか無い月は日次管理にならず、手入力の実績を触らない', async () => {
      const memberId = await makeMember()
      const { projectId, taskIds } = await makeProject(1)
      const row = await makeAssignment(
        projectId,
        taskIds[0] as string,
        memberId,
        { '2026-06': 1 },
        { '2026-06': 0.7 },
      )
      await insertProjectRecord(memberId, projectId, '2026-06-20', 540, 1020)

      const diff = await reconcile(memberId, '2026-06')

      expect(diff.assignments).toEqual([])
      expect(await isOwned(memberId, '2026-06')).toBe(false)
      const [stored] = (await actualsOf(memberId)).filter((r) => r.id === row)
      expect(stored?.actual_monthly_values).toEqual({ '2026-06': 0.7 })
    })

    it('枠をすべて消すと、日次が書いた月のキーだけ消え、他の月の手入力は残る', async () => {
      const memberId = await makeMember()
      const { projectId, taskIds } = await makeProject(1)
      const row = await makeAssignment(
        projectId,
        taskIds[0] as string,
        memberId,
        { '2026-04': 0.5, '2026-05': 0.5 },
        { '2026-04': 0.3 },
      )
      const recordId = await insertProjectRecord(
        memberId,
        projectId,
        '2026-05-11',
        540,
        1020,
      )
      await reconcile(memberId, '2026-05')
      expect((await actualsOf(memberId))[0]?.actual_monthly_values).toEqual({
        '2026-04': 0.3,
        '2026-05': 0.05,
      })

      await pool.query(`DELETE FROM daily_records WHERE id = $1`, [recordId])
      const diff = await reconcile(memberId, '2026-05')

      const [stored] = (await actualsOf(memberId)).filter((r) => r.id === row)
      expect(stored?.actual_monthly_values).toEqual({ '2026-04': 0.3 })
      expect(await isOwned(memberId, '2026-05')).toBe(false)
      expect(diff.managedMonths).toEqual([
        { memberId, month: '2026-05', managed: false },
      ])
    })

    it('反証: 日次が所有していない月は、枠が無くても手入力の実績を消さない', async () => {
      const memberId = await makeMember()
      const { projectId, taskIds } = await makeProject(1)
      await makeAssignment(
        projectId,
        taskIds[0] as string,
        memberId,
        { '2026-05': 0.5 },
        { '2026-05': 0.45 },
      )

      const diff = await reconcile(memberId, '2026-05')

      expect(diff.assignments).toEqual([])
      expect((await actualsOf(memberId))[0]?.actual_monthly_values).toEqual({
        '2026-05': 0.45,
      })
    })

    it('日次管理の月は日次が全キーを所有する（計画の無い通常タスクに残る手入力の実績は消える）', async () => {
      const memberId = await makeMember()
      const { projectId, taskIds } = await makeProject(2)
      const planned = await makeAssignment(
        projectId,
        taskIds[0] as string,
        memberId,
        { '2026-05': 0.5 },
      )
      const stale = await makeAssignment(
        projectId,
        taskIds[1] as string,
        memberId,
        {},
        { '2026-05': 0.2, '2026-04': 0.1 },
      )
      await insertProjectRecord(memberId, projectId, '2026-05-11', 540, 1020)

      await reconcile(memberId, '2026-05')

      const rows = new Map((await actualsOf(memberId)).map((r) => [r.id, r]))
      expect(rows.get(planned)?.actual_monthly_values).toEqual({
        '2026-05': 0.05,
      })
      // 通常タスクの行は、他の月のキーが残っているので行そのものは消さない
      expect(rows.get(stale)?.actual_monthly_values).toEqual({ '2026-04': 0.1 })
    })

    it('計画のある案件に時間が無ければ、その行の実績は0になる', async () => {
      const memberId = await makeMember()
      const worked = await makeProject(1)
      const idle = await makeProject(1)
      await makeAssignment(
        worked.projectId,
        worked.taskIds[0] as string,
        memberId,
        {
          '2026-05': 0.5,
        },
      )
      const idleRow = await makeAssignment(
        idle.projectId,
        idle.taskIds[0] as string,
        memberId,
        { '2026-05': 0.5 },
      )
      await insertProjectRecord(
        memberId,
        worked.projectId,
        '2026-05-11',
        540,
        1020,
      )

      await reconcile(memberId, '2026-05')

      const rows = new Map((await actualsOf(memberId)).map((r) => [r.id, r]))
      expect(rows.get(idleRow)?.actual_monthly_values).toEqual({ '2026-05': 0 })
    })

    it('計画の無い案件の時間は計画外作業タスクの行へ書き、枠が消えたら行は消えてタスクは残る', async () => {
      const memberId = await makeMember()
      const { projectId } = await makeProject(1)
      const recordId = await insertProjectRecord(
        memberId,
        projectId,
        '2026-05-11',
        540,
        1020,
      )

      const created = await reconcile(memberId, '2026-05')

      expect(created.projects).toHaveLength(1)
      expect(created.projects[0]).toMatchObject({
        systemKind: 'unplanned_work',
        parentId: projectId,
      })
      const [row] = await actualsOf(memberId)
      expect(row).toMatchObject({
        task_id: created.projects[0]?.id,
        monthly_values: {},
        actual_monthly_values: { '2026-05': 0.05 },
      })

      await pool.query(`DELETE FROM daily_records WHERE id = $1`, [recordId])
      const removed = await reconcile(memberId, '2026-05')

      expect(removed.removedAssignmentIds).toEqual([row?.id])
      expect(await actualsOf(memberId)).toHaveLength(0)
      const tasks = await pool.query(
        `SELECT id FROM projects WHERE parent_id = $1 AND system_kind = 'unplanned_work'`,
        [projectId],
      )
      expect(tasks.rows).toHaveLength(1)
    })

    it('計画外の案件に計画値が入ると、実績は計画のある行へ移り、計画外の行は消える', async () => {
      const memberId = await makeMember()
      const { projectId, taskIds } = await makeProject(1)
      await insertProjectRecord(memberId, projectId, '2026-05-11', 540, 1020)
      await reconcile(memberId, '2026-05')
      const [unplanned] = await actualsOf(memberId)

      const planned = await makeAssignment(
        projectId,
        taskIds[0] as string,
        memberId,
        { '2026-05': 0.3 },
      )
      const diff = await reconcile(memberId, '2026-05')

      expect(diff.removedAssignmentIds).toEqual([unplanned?.id])
      const rows = await actualsOf(memberId)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        id: planned,
        actual_monthly_values: { '2026-05': 0.05 },
      })
    })

    it('日をまたぐ枠は0時で分け、月をまたぐ分はそれぞれの月に入る', async () => {
      const memberId = await makeMember()
      const { projectId, taskIds } = await makeProject(1)
      const row = await makeAssignment(
        projectId,
        taskIds[0] as string,
        memberId,
        {
          '2026-04': 1,
          '2026-05': 1,
        },
      )
      // 4/30 20:00 〜 5/1 04:00（4月に240分、5月に240分）。240分 = 0.025 → 0.03
      await insertProjectRecord(memberId, projectId, '2026-04-30', 1200, 1680)

      await reconcile(memberId, '2026-04')
      await reconcile(memberId, '2026-05')

      const [stored] = (await actualsOf(memberId)).filter((r) => r.id === row)
      expect(stored?.actual_monthly_values).toEqual({
        '2026-04': 0.03,
        '2026-05': 0.03,
      })
    })

    it('境界: 最長（31日）の枠が月初へ15分だけかかる場合も拾う（開始日の下限で取りこぼさない）', async () => {
      const me = await makePerson('viewer')
      const memberId = me.memberId as string
      const { projectId, taskIds } = await makeProject(1)
      await makeAssignment(projectId, taskIds[0] as string, memberId, {
        '2025-04': 1,
      })
      // 2025-03-01 0:15 から31日間 → 2025-04-01 0:15 まで（4月には15分だけ）
      await insertProjectRecord(
        memberId,
        projectId,
        '2025-03-01',
        15,
        15 + 44640,
      )

      await reconcile(memberId, '2025-04')

      // 15分は 0.00 人月だが、案件枠の実績があるので日次管理になる
      expect(await isOwned(memberId, '2025-04')).toBe(true)
      expect((await actualsOf(memberId))[0]?.actual_monthly_values).toEqual({
        '2025-04': 0,
      })
      // 一覧も、4/1 だけを指定して拾える
      const list = await api(me).get(
        `/api/dailyRecords?memberId=${memberId}&from=2025-04-01&to=2025-04-01`,
      )
      expect(list.json().records).toHaveLength(1)
    })

    it('締め済み月は何もしない（枠があっても実績を書かず、所有も作らない）。解除すれば反映する', async () => {
      const memberId = await makeMember()
      const { projectId, taskIds } = await makeProject(1)
      const row = await makeAssignment(
        projectId,
        taskIds[0] as string,
        memberId,
        { '2025-12': 0.5 },
        { '2025-12': 0.4 },
      )
      await insertProjectRecord(memberId, projectId, '2025-12-10', 540, 1020)
      await closeMonth('2025-12')

      const closed = await reconcile(memberId, '2025-12')

      expect(closed.assignments).toEqual([])
      expect(await isOwned(memberId, '2025-12')).toBe(false)
      expect((await actualsOf(memberId))[0]?.actual_monthly_values).toEqual({
        '2025-12': 0.4,
      })

      await closeMonth('2025-12', 'reopen')
      await reconcile(memberId, '2025-12')
      const [stored] = (await actualsOf(memberId)).filter((r) => r.id === row)
      expect(stored?.actual_monthly_values).toEqual({ '2025-12': 0.05 })
    })

    it('全社設定の稼働日数・1日の時間で換算が変わる（未設定は8時間・20日）', async () => {
      const memberId = await makeMember()
      const { projectId, taskIds } = await makeProject(1)
      const row = await makeAssignment(
        projectId,
        taskIds[0] as string,
        memberId,
        {
          '2026-05': 1,
        },
      )
      await insertProjectRecord(memberId, projectId, '2026-05-11', 540, 1020)
      await reconcile(memberId, '2026-05')
      expect((await actualsOf(memberId))[0]?.actual_monthly_values).toEqual({
        '2026-05': 0.05,
      })

      await pool.query(
        `INSERT INTO app_settings (id, fiscal_year, metadata, hours_per_day, workdays_per_month)
         VALUES (1, 2026, '{}', 8, 10)`,
      )
      try {
        await reconcile(memberId, '2026-05')
        const [stored] = (await actualsOf(memberId)).filter((r) => r.id === row)
        // 480分 ÷（60×8×10）= 0.10
        expect(stored?.actual_monthly_values).toEqual({ '2026-05': 0.1 })
      } finally {
        await pool.query(`DELETE FROM app_settings WHERE id = 1`)
      }
    })

    it('反証: 他の担当者の枠・行には影響しない', async () => {
      const mine = await makeMember()
      const other = await makeMember()
      const { projectId, taskIds } = await makeProject(1)
      await makeAssignment(projectId, taskIds[0] as string, mine, {
        '2026-05': 0.5,
      })
      const otherRow = await makeAssignment(
        projectId,
        taskIds[0] as string,
        other,
        { '2026-05': 0.5 },
        { '2026-05': 0.33 },
      )
      await insertProjectRecord(mine, projectId, '2026-05-11', 540, 1020)

      await reconcile(mine, '2026-05')

      const [stored] = await actualsOf(other)
      expect(stored).toMatchObject({
        id: otherRow,
        actual_monthly_values: { '2026-05': 0.33 },
      })
      expect(await isOwned(other, '2026-05')).toBe(false)
    })
  })

  describe('T14: /api/dailyRecords', () => {
    const base = (
      memberId: string | null,
      extra: Record<string, unknown> = {},
    ) => ({
      memberId,
      projectId: null,
      workDate: '2026-05-18',
      startMinute: 540,
      endMinute: 600,
      ...extra,
    })

    it('未認証は401', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/dailyRecords?memberId=${MEMBER_A}&from=2026-05-01&to=2026-05-31`,
      })
      expect(res.statusCode).toBe(401)
    })

    it.each(['partner', 'viewer'] as const)(
      '%s でも自分の枠は作成・変更・削除できる（data:write を要らない）',
      async (role) => {
        const me = await makePerson(role)
        const created = await api(me).post(
          base(me.memberId, { note: '自分のメモ' }),
        )
        expect(created.statusCode).toBe(201)
        const record = created.json().record
        expect(record).toMatchObject({
          memberId: me.memberId,
          note: '自分のメモ',
          canReadNote: true,
          enteredAsProxy: false,
          enteredByName: me.name,
        })

        const patched = await api(me).patch(record.id, { endMinute: 660 })
        expect(patched.statusCode).toBe(200)
        expect(patched.json().record.endMinute).toBe(660)

        const list = await api(me).get(
          `/api/dailyRecords?memberId=${me.memberId}&from=2026-05-18&to=2026-05-18`,
        )
        expect(list.statusCode).toBe(200)
        expect(list.json()).toMatchObject({
          asOf: '2026-06-15',
          timeZone: 'Asia/Tokyo',
        })
        expect(list.json().records).toHaveLength(1)

        const deleted = await api(me).delete(record.id)
        expect(deleted.statusCode).toBe(200)
        expect(deleted.json().record).toBeNull()
      },
    )

    it('クライアントが決めたidで作成できる。不正なidは400', async () => {
      const me = await makePerson('viewer')
      const id = crypto.randomUUID()
      const created = await api(me).post({ ...base(me.memberId), id })
      expect(created.statusCode).toBe(201)
      expect(created.json().record.id).toBe(id)
      const bad = await api(me).post({
        ...base(me.memberId, { startMinute: 720, endMinute: 780 }),
        id: 'not-a-uuid',
      })
      expect(bad.statusCode).toBe(400)
    })

    it('反証: 代理入力の権限が無い利用者は、他人の枠を作成・変更・削除できない（403）', async () => {
      const owner = await makePerson('viewer')
      const created = await api(owner).post(base(owner.memberId))
      const recordId = created.json().record.id as string

      for (const role of ['partner', 'viewer', 'editor'] as const) {
        const other = await makePerson(role)
        expect(
          (
            await api(other).post(
              base(owner.memberId, { startMinute: 720, endMinute: 780 }),
            )
          ).statusCode,
        ).toBe(403)
        expect(
          (await api(other).patch(recordId, { endMinute: 660 })).statusCode,
        ).toBe(403)
        expect((await api(other).delete(recordId)).statusCode).toBe(403)
      }
      // 担当者に未紐づけの利用者も同じ
      const unlinked = await makePerson('editor', false)
      expect(
        (
          await api(unlinked).post(
            base(owner.memberId, { startMinute: 720, endMinute: 780 }),
          )
        ).statusCode,
      ).toBe(403)

      const after = await pool.query(
        `SELECT end_minute FROM daily_records WHERE id = $1`,
        [recordId],
      )
      expect(after.rows).toEqual([{ end_minute: 600 }])
    })

    it('本人以外も時間と案件は読めるが、メモは読めない', async () => {
      const owner = await makePerson('viewer')
      await api(owner).post(base(owner.memberId, { note: '見せない日記' }))
      const other = await makePerson('partner')

      const list = await api(other).get(
        `/api/dailyRecords?memberId=${owner.memberId}&from=2026-05-18&to=2026-05-18`,
      )

      expect(list.statusCode).toBe(200)
      const [record] = list.json().records
      expect(record).toMatchObject({ startMinute: 540, canReadNote: false })
      expect(Object.hasOwn(record, 'note')).toBe(false)
      expect(list.body).not.toContain('見せない日記')
    })

    it('manager・admin は代理入力でき、代理であることと入力者の名前が残る', async () => {
      const owner = await makePerson('partner')
      for (const role of ['manager', 'admin'] as const) {
        const proxy = await makePerson(role, role === 'manager')
        const start = role === 'manager' ? 540 : 720
        const created = await api(proxy).post(
          base(owner.memberId, { startMinute: start, endMinute: start + 60 }),
        )
        expect(created.statusCode).toBe(201)
        expect(created.json().record).toMatchObject({
          memberId: owner.memberId,
          enteredAsProxy: true,
          enteredByName: proxy.name,
        })
      }
      // 本人が直すと、代理入力の印は外れる（最後の書込みの事実）
      const list = await api(owner).get(
        `/api/dailyRecords?memberId=${owner.memberId}&from=2026-05-18&to=2026-05-18`,
      )
      const first = list.json().records[0]
      const patched = await api(owner).patch(first.id, { endMinute: 615 })
      expect(patched.json().record).toMatchObject({
        enteredAsProxy: false,
        enteredByName: owner.name,
      })
    })

    it('メモ: 代理入力者は自分が書いたメモだけ読め、本人のメモは読めず書き換えられない', async () => {
      const owner = await makePerson('viewer')
      const proxy = await makePerson('manager')
      const range = `/api/dailyRecords?memberId=${owner.memberId}&from=2026-05-18&to=2026-05-18`

      // 代理入力者が書いたメモ: 本人も代理入力者も読める
      const created = await api(proxy).post(
        base(owner.memberId, { note: '代理で書いた' }),
      )
      const id = created.json().record.id as string
      expect(created.json().record.note).toBe('代理で書いた')
      expect((await api(owner).get(range)).json().records[0].note).toBe(
        '代理で書いた',
      )

      // 本人が書き換えると、代理入力者は読めなくなる
      expect(
        (await api(owner).patch(id, { note: '本人が書き直した' })).statusCode,
      ).toBe(200)
      const proxyView = await api(proxy).get(range)
      expect(proxyView.json().records[0].canReadNote).toBe(false)
      expect(proxyView.body).not.toContain('本人が書き直した')

      // 代理入力者は、見えないメモを書き換えられない（空にするのも不可）
      expect((await api(proxy).patch(id, { note: '上書き' })).statusCode).toBe(
        403,
      )
      expect((await api(proxy).patch(id, { note: '' })).statusCode).toBe(403)
      // メモに触れない変更（時刻）は通り、応答にメモは入らず、本人のメモは残る
      const moved = await api(proxy).patch(id, { endMinute: 660 })
      expect(moved.statusCode).toBe(200)
      expect(moved.body).not.toContain('本人が書き直した')
      expect((await api(owner).get(range)).json().records[0].note).toBe(
        '本人が書き直した',
      )

      // 本人がメモを消せば、代理入力者はまた書ける
      expect((await api(owner).patch(id, { note: '' })).statusCode).toBe(200)
      expect(
        (await api(proxy).patch(id, { note: '再び代理' })).statusCode,
      ).toBe(200)
    })

    it('反証: 管理者のGET・書込み応答・監査証跡のどこにもメモの本文が出ない', async () => {
      const owner = await makePerson('viewer')
      const admin = await makePerson('admin', false)
      const created = await api(owner).post(
        base(owner.memberId, { note: '秘密の日記その一' }),
      )
      const id = created.json().record.id as string
      await api(owner).patch(id, { note: '秘密の日記その二' })

      const list = await api(admin).get(
        `/api/dailyRecords?memberId=${owner.memberId}&from=2026-05-18&to=2026-05-18`,
      )
      expect(list.body).not.toContain('秘密の日記')

      // 管理者が時刻を直しても、応答にメモは入らない
      const moved = await api(admin).patch(id, { endMinute: 660 })
      expect(moved.statusCode).toBe(200)
      expect(moved.body).not.toContain('秘密の日記')

      await api(owner).delete(id)
      const logs = await pool.query(
        `SELECT action, changes FROM audit_logs WHERE entity = 'dailyRecords' AND entity_id = $1 ORDER BY occurred_at`,
        [id],
      )
      expect(logs.rows.map((r) => r.action)).toEqual([
        'create',
        'update',
        'update',
        'delete',
      ])
      const dump = JSON.stringify(logs.rows)
      expect(dump).not.toContain('秘密の日記')
      expect(dump).toContain('[非表示]')
      // 誰が書いたかは追える
      expect(logs.rows[3].changes.noteAuthorUserId).toBe(owner.userId)

      // 監査証跡のAPI（管理者が読む画面）にも出ない
      const viaApi = await api(admin).get(
        `/api/auditLogs?entity=dailyRecords&entityId=${id}`,
      )
      expect(viaApi.statusCode).toBe(200)
      expect(viaApi.body).not.toContain('秘密の日記')
    })

    it('入力の検証: 担当者の付け替え・タスクの指定・不正な時刻は400', async () => {
      const me = await makePerson('manager')
      const other = await makePerson('viewer')
      const { projectId, taskIds } = await makeProject(1)
      const created = await api(me).post(base(me.memberId, { projectId }))
      expect(created.statusCode).toBe(201)
      const id = created.json().record.id as string

      // 担当者の付け替え（代理入力の権限があっても不可）
      expect(
        (await api(me).patch(id, { memberId: other.memberId })).statusCode,
      ).toBe(400)
      // 同じ担当者を送り直すのは変更ではない
      expect(
        (await api(me).patch(id, { memberId: me.memberId })).statusCode,
      ).toBe(200)
      // タスク（level≠0）・存在しない案件
      expect(
        (await api(me).patch(id, { projectId: taskIds[0] })).statusCode,
      ).toBe(400)
      expect(
        (
          await api(me).post(
            base(me.memberId, {
              projectId: taskIds[0],
              startMinute: 720,
              endMinute: 780,
            }),
          )
        ).statusCode,
      ).toBe(400)
      expect(
        (
          await api(me).patch(id, {
            projectId: '00000000-0000-4000-8000-00000000dead',
          })
        ).statusCode,
      ).toBe(400)
      // 15分刻みでない・終了が開始以前・存在しない担当者
      expect((await api(me).patch(id, { endMinute: 601 })).statusCode).toBe(400)
      expect((await api(me).patch(id, { endMinute: 540 })).statusCode).toBe(400)
      expect(
        (await api(me).post(base('00000000-0000-4000-8000-00000000dead')))
          .statusCode,
      ).toBe(400)
      // 未分類へ戻すのは通る
      const cleared = await api(me).patch(id, { projectId: null })
      expect(cleared.statusCode).toBe(200)
      expect(cleared.json().record.projectId).toBeNull()
    })

    it('重なりの禁止: 作成・変更とも409。接するだけ・自分自身の伸縮・他の担当者は通る', async () => {
      const me = await makePerson('viewer')
      const first = await api(me).post(base(me.memberId)) // 9:00-10:00
      const id = first.json().record.id as string

      const overlapping = await api(me).post(
        base(me.memberId, { startMinute: 570, endMinute: 630 }),
      )
      expect(overlapping.statusCode).toBe(409)
      expect(overlapping.json().error).toBe(
        '他の作業記録と時間が重なっています',
      )

      // 接するだけは通る（10:00-11:00）
      const touching = await api(me).post(
        base(me.memberId, { startMinute: 600, endMinute: 660 }),
      )
      expect(touching.statusCode).toBe(201)
      // 伸ばして隣へ食い込むのは409、自分の範囲内の伸縮は通る
      expect((await api(me).patch(id, { endMinute: 615 })).statusCode).toBe(409)
      expect((await api(me).patch(id, { startMinute: 510 })).statusCode).toBe(
        200,
      )
      // 前日から日をまたいで食い込む枠も409（開始日が違っても比べる）
      expect(
        (
          await api(me).post(
            base(me.memberId, {
              workDate: '2026-05-17',
              startMinute: 1380,
              endMinute: 1440 + 540,
            }),
          )
        ).statusCode,
      ).toBe(409)
      // 代理入力でも同じ
      const proxy = await makePerson('manager')
      expect(
        (
          await api(proxy).post(
            base(me.memberId, { startMinute: 630, endMinute: 690 }),
          )
        ).statusCode,
      ).toBe(409)
      // 他の担当者の同じ時間は通る
      expect((await api(proxy).post(base(proxy.memberId))).statusCode).toBe(201)
    })

    it('反証: 重なる2つの作成が同時に来ても、通るのは1つだけ', async () => {
      const me = await makePerson('viewer')
      const results = await Promise.all([
        api(me).post(base(me.memberId, { startMinute: 540, endMinute: 660 })),
        api(me).post(base(me.memberId, { startMinute: 600, endMinute: 720 })),
        api(me).post(base(me.memberId, { startMinute: 570, endMinute: 630 })),
      ])
      const codes = results.map((r) => r.statusCode).sort()
      expect(codes).toEqual([201, 409, 409])
      const stored = await pool.query(
        `SELECT id FROM daily_records WHERE member_id = $1`,
        [me.memberId],
      )
      expect(stored.rows).toHaveLength(1)
    })

    it('楽観ロック: 古い更新時刻を申告した変更は412、最新なら通る', async () => {
      const me = await makePerson('viewer')
      const created = await api(me).post(base(me.memberId))
      const { id, updatedAt } = created.json().record
      const first = await api(me).patch(
        id,
        { endMinute: 660 },
        { 'x-expected-updated-at': updatedAt },
      )
      expect(first.statusCode).toBe(200)

      const stale = await api(me).patch(
        id,
        { endMinute: 720 },
        { 'x-expected-updated-at': updatedAt },
      )
      expect(stale.statusCode).toBe(412)
      expect(
        (
          await api(me).patch(
            id,
            { endMinute: 720 },
            { 'x-expected-updated-at': first.json().record.updatedAt },
          )
        ).statusCode,
      ).toBe(200)
      expect(
        (
          await api(me).patch(
            id,
            { endMinute: 780 },
            { 'x-expected-updated-at': 'not-a-date' },
          )
        ).statusCode,
      ).toBe(400)
    })

    it('締め済み月: 作成・変更・削除・付け替え・メモ編集・月をまたぐ移動がすべて400', async () => {
      const me = await makePerson('manager')
      const { projectId } = await makeProject(0)
      const inside = await api(me).post(
        base(me.memberId, { workDate: '2025-10-15', note: '締め前のメモ' }),
      )
      const outside = await api(me).post(
        base(me.memberId, { workDate: '2025-11-04' }),
      )
      expect(inside.statusCode).toBe(201)
      const insideId = inside.json().record.id as string
      const outsideId = outside.json().record.id as string
      await closeMonth('2025-10')

      const expectClosed = async (
        res: Awaited<ReturnType<typeof app.inject>>,
      ) => {
        expect(res.statusCode).toBe(400)
        expect(res.json().error).toBe('2025-10は締め済みのため変更できません')
      }
      await expectClosed(
        await api(me).post(base(me.memberId, { workDate: '2025-10-20' })),
      )
      await expectClosed(await api(me).patch(insideId, { endMinute: 660 }))
      await expectClosed(await api(me).patch(insideId, { projectId }))
      await expectClosed(await api(me).patch(insideId, { note: '書き換え' }))
      await expectClosed(await api(me).delete(insideId))
      // 締め済み月から外へ出す・外から締め済み月へ入れる（片側だけ含む）
      await expectClosed(
        await api(me).patch(insideId, { workDate: '2025-11-05' }),
      )
      await expectClosed(
        await api(me).patch(outsideId, { workDate: '2025-10-21' }),
      )
      // 月末から日をまたいで締め済み月にかかる枠
      await expectClosed(
        await api(me).post(
          base(me.memberId, {
            workDate: '2025-09-30',
            startMinute: 1380,
            endMinute: 1500,
          }),
        ),
      )
      // 締めていない月は通る
      expect(
        (await api(me).patch(outsideId, { endMinute: 660 })).statusCode,
      ).toBe(200)

      const stored = await pool.query(
        `SELECT work_date::text, end_minute, note FROM daily_records WHERE id = $1`,
        [insideId],
      )
      expect(stored.rows).toEqual([
        { work_date: '2025-10-15', end_minute: 600, note: '締め前のメモ' },
      ])
    })

    it('一覧の期間: 62日は取れ、63日・逆順・不正な日付は400。期間にかかる日またぎの枠も返す', async () => {
      const me = await makePerson('viewer')
      // 5/31 23:00 〜 6/1 01:00
      await api(me).post(
        base(me.memberId, {
          workDate: '2026-05-31',
          startMinute: 1380,
          endMinute: 1500,
        }),
      )
      const get = (from: string, to: string) =>
        api(me).get(
          `/api/dailyRecords?memberId=${me.memberId}&from=${from}&to=${to}`,
        )
      expect((await get('2026-05-01', '2026-07-01')).statusCode).toBe(200)
      expect((await get('2026-05-01', '2026-07-02')).statusCode).toBe(400)
      expect((await get('2026-06-02', '2026-06-01')).statusCode).toBe(400)
      expect((await get('2026-02-30', '2026-03-01')).statusCode).toBe(400)
      expect(
        (await api(me).get('/api/dailyRecords?from=2026-06-01&to=2026-06-01'))
          .statusCode,
      ).toBe(400)
      // 6/1 だけを取っても、前日から続く枠が入る。6/2 には入らない
      expect(
        (await get('2026-06-01', '2026-06-01')).json().records,
      ).toHaveLength(1)
      expect(
        (await get('2026-06-02', '2026-06-02')).json().records,
      ).toHaveLength(0)
    })

    it('書込みの応答に再集計の結果（アサイン行・計画外作業タスク・所有の変化）が入る', async () => {
      const me = await makePerson('viewer')
      const memberId = me.memberId as string
      const planned = await makeProject(1)
      const row = await makeAssignment(
        planned.projectId,
        planned.taskIds[0] as string,
        memberId,
        { '2026-05': 0.5 },
      )
      const unplanned = await makeProject(1)

      // 計画のある案件へ8時間 → 0.05人月
      const first = await api(me).post(
        base(memberId, {
          projectId: planned.projectId,
          workDate: '2026-05-19',
          startMinute: 540,
          endMinute: 1020,
        }),
      )
      expect(first.statusCode).toBe(201)
      expect(first.json()).toMatchObject({
        assignments: [{ id: row, actualMonthlyValues: { '2026-05': 0.05 } }],
        removedAssignmentIds: [],
        projects: [],
        managedMonths: [{ memberId, month: '2026-05', managed: true }],
      })

      // 計画の無い案件へ4時間 → 計画外作業タスクと行ができる
      const second = await api(me).post(
        base(memberId, {
          projectId: unplanned.projectId,
          workDate: '2026-05-20',
          startMinute: 540,
          endMinute: 780,
        }),
      )
      const body = second.json()
      expect(body.projects).toHaveLength(1)
      expect(body.projects[0]).toMatchObject({
        name: '計画外作業',
        systemKind: 'unplanned_work',
        parentId: unplanned.projectId,
      })
      // クライアントのスキーマが受け取れる形（未設定の説明はnullでなく欠落）
      expect(Object.hasOwn(body.projects[0], 'description')).toBe(false)
      expect(body.assignments).toHaveLength(1)
      expect(body.assignments[0]).toMatchObject({
        taskId: body.projects[0].id,
        actualMonthlyValues: { '2026-05': 0.03 },
      })
      expect(body.managedMonths).toEqual([])

      // 計画外の枠を消す → 行が消える
      const removed = await api(me).delete(body.record.id)
      expect(removed.json().removedAssignmentIds).toEqual([
        body.assignments[0].id,
      ])

      // 最後の案件枠を消す → 日次管理でなくなり、所有を手放す
      const last = await api(me).delete(first.json().record.id)
      expect(last.json().managedMonths).toEqual([
        { memberId, month: '2026-05', managed: false },
      ])
      expect((await actualsOf(memberId))[0]?.actual_monthly_values).toEqual({})

      // 再集計で変わったアサイン行も監査証跡に残る（操作者つき）
      const logs = await pool.query(
        `SELECT actor_id FROM audit_logs WHERE entity = 'assignments' AND entity_id = $1`,
        [row],
      )
      expect(logs.rows.length).toBeGreaterThanOrEqual(2)
      expect(new Set(logs.rows.map((r) => r.actor_id))).toEqual(
        new Set([me.userId]),
      )
    })

    it('枠を別の月へ動かすと、動かす前と後の両方の月を再集計する', async () => {
      const me = await makePerson('viewer')
      const memberId = me.memberId as string
      const { projectId, taskIds } = await makeProject(1)
      await makeAssignment(projectId, taskIds[0] as string, memberId, {
        '2026-04': 0.5,
        '2026-05': 0.5,
      })
      const created = await api(me).post(
        base(memberId, {
          projectId,
          workDate: '2026-04-20',
          startMinute: 540,
          endMinute: 1020,
        }),
      )
      const moved = await api(me).patch(created.json().record.id, {
        workDate: '2026-05-20',
      })
      expect(moved.statusCode).toBe(200)
      expect((await actualsOf(memberId))[0]?.actual_monthly_values).toEqual({
        '2026-05': 0.05,
      })
      expect(
        [...moved.json().managedMonths].sort((a, b) =>
          a.month.localeCompare(b.month),
        ),
      ).toEqual([
        { memberId, month: '2026-04', managed: false },
        { memberId, month: '2026-05', managed: true },
      ])
    })

    it('反証: 同じ担当者×月への同時の書込みでも、実績は最終状態と一致する', async () => {
      const me = await makePerson('viewer')
      const memberId = me.memberId as string
      const { projectId, taskIds } = await makeProject(1)
      await makeAssignment(projectId, taskIds[0] as string, memberId, {
        '2026-05': 1,
      })
      // 8時間×6日を同時に投げる → 2880分 = 0.30人月
      const days = ['11', '12', '13', '14', '15', '18']
      const results = await Promise.all(
        days.map((day) =>
          api(me).post(
            base(memberId, {
              projectId,
              workDate: `2026-05-${day}`,
              startMinute: 540,
              endMinute: 1020,
            }),
          ),
        ),
      )
      expect(results.map((r) => r.statusCode)).toEqual(days.map(() => 201))
      expect((await actualsOf(memberId))[0]?.actual_monthly_values).toEqual({
        '2026-05': 0.3,
      })
    })

    it('managed-months は範囲内の所有だけを返し、unclassified-summary は実績の未分類だけを数える', async () => {
      const me = await makePerson('viewer')
      const memberId = me.memberId as string
      const { projectId } = await makeProject(0)
      await api(me).post(base(memberId, { projectId, workDate: '2026-03-10' }))
      // 未分類: 3月に2枠（60分・30分）、今日以降（予定）に1枠
      await api(me).post(base(memberId, { workDate: '2026-03-11' }))
      await api(me).post(
        base(memberId, {
          workDate: '2026-03-12',
          startMinute: 600,
          endMinute: 630,
        }),
      )
      await api(me).post(base(memberId, { workDate: '2026-06-20' }))

      const managed = await api(me).get(
        '/api/dailyRecords/managed-months?from=2026-03&to=2026-03',
      )
      expect(managed.statusCode).toBe(200)
      expect(
        managed
          .json()
          .filter((m: { memberId: string }) => m.memberId === memberId),
      ).toEqual([{ memberId, month: '2026-03' }])
      expect(
        (
          await api(me).get(
            '/api/dailyRecords/managed-months?from=2026-01&to=2026-02',
          )
        )
          .json()
          .filter((m: { memberId: string }) => m.memberId === memberId),
      ).toEqual([])
      expect(
        (
          await api(me).get(
            '/api/dailyRecords/managed-months?from=2026-3&to=2026-03',
          )
        ).statusCode,
      ).toBe(400)

      const summary = await api(me).get(
        '/api/dailyRecords/unclassified-summary?month=2026-03',
      )
      expect(summary.statusCode).toBe(200)
      expect(
        summary
          .json()
          .filter((s: { memberId: string }) => s.memberId === memberId),
      ).toEqual([{ memberId, count: 2, minutes: 90 }])
      // 予定の未分類（6/20）は数えない
      expect(
        (
          await api(me).get(
            '/api/dailyRecords/unclassified-summary?month=2026-06',
          )
        )
          .json()
          .filter((s: { memberId: string }) => s.memberId === memberId),
      ).toEqual([])
      expect(summary.body).not.toContain('note')
    })

    it('存在しない枠の変更・削除は404', async () => {
      const me = await makePerson('manager')
      const missing = '00000000-0000-4000-8000-00000000dead'
      expect(
        (await api(me).patch(missing, { endMinute: 660 })).statusCode,
      ).toBe(404)
      expect((await api(me).delete(missing)).statusCode).toBe(404)
      expect(
        (await api(me).patch('not-a-uuid', { endMinute: 660 })).statusCode,
      ).toBe(404)
    })
  })

  // ───────────────────────── 既存の書込み経路と日付の変わり目（DR-F05） ─────────────────────────

  function json(person: Person) {
    const headers = { authorization: `Bearer ${person.token}` }
    return {
      get: (url: string) => app.inject({ method: 'GET', url, headers }),
      post: (url: string, payload: Record<string, unknown>) =>
        app.inject({ method: 'POST', url, headers, payload }),
      patch: (url: string, payload: Record<string, unknown>) =>
        app.inject({ method: 'PATCH', url, headers, payload }),
      delete: (url: string) =>
        app.inject({
          method: 'DELETE',
          url,
          headers: { ...headers, 'content-type': 'application/json' },
        }),
    }
  }

  /** 案件枠を1つ作る（8時間・既定は9:00〜17:00）。作成者が本人なら再集計まで走る */
  function postRecord(
    person: Person,
    projectId: string,
    workDate: string,
    startMinute = 540,
    endMinute = 1020,
  ) {
    return api(person).post({
      memberId: person.memberId,
      projectId,
      workDate,
      startMinute,
      endMinute,
    })
  }

  describe('T16: アサインの書込みと日次管理の月', () => {
    it('日次管理の月の実績は手で変えられない（400）。値が同じなら通り、他の月は従来どおり変えられる', async () => {
      const editor = await makePerson('editor')
      const me = await makePerson('viewer')
      const memberId = me.memberId as string
      const { projectId, taskIds } = await makeProject(1)
      const row = await makeAssignment(
        projectId,
        taskIds[0] as string,
        memberId,
        {
          '2026-04': 0.5,
          '2026-05': 0.5,
        },
      )
      expect((await postRecord(me, projectId, '2026-05-11')).statusCode).toBe(
        201,
      )

      // 日次管理の月（5月）の値を変える
      const changed = await json(editor).patch(`/api/assignments/${row}`, {
        actualMonthlyValues: { '2026-05': 0.4 },
      })
      expect(changed.statusCode).toBe(400)
      expect(changed.json().error).toBe(
        '2026-05の実績は日次の作業記録から集計されるため、直接は変更できません',
      )
      // 日次管理の月のキーを消すのも変更
      expect(
        (
          await json(editor).patch(`/api/assignments/${row}`, {
            actualMonthlyValues: {},
          })
        ).statusCode,
      ).toBe(400)
      // 値が同じまま、日次管理でない月（4月）を足すのは通る（クライアントはマップを丸ごと送る）
      const same = await json(editor).patch(`/api/assignments/${row}`, {
        actualMonthlyValues: { '2026-05': 0.05, '2026-04': 0.45 },
      })
      expect(same.statusCode).toBe(200)
      expect((await actualsOf(memberId))[0]?.actual_monthly_values).toEqual({
        '2026-04': 0.45,
        '2026-05': 0.05,
      })
    })

    it('反証: 日次管理でない担当者の実績は、従来どおり手で変えられる', async () => {
      const editor = await makePerson('editor')
      const memberId = await makeMember()
      const { projectId, taskIds } = await makeProject(1)
      const row = await makeAssignment(
        projectId,
        taskIds[0] as string,
        memberId,
        {
          '2026-05': 0.5,
        },
      )
      const res = await json(editor).patch(`/api/assignments/${row}`, {
        actualMonthlyValues: { '2026-05': 0.4 },
      })
      expect(res.statusCode).toBe(200)
    })

    it('日次管理の月へ、実績つきの行を新しく作れない。計画だけの行は作れる', async () => {
      const editor = await makePerson('editor')
      const me = await makePerson('viewer')
      const memberId = me.memberId as string
      const worked = await makeProject(1)
      const other = await makeProject(1)
      await makeAssignment(
        worked.projectId,
        worked.taskIds[0] as string,
        memberId,
        {
          '2026-05': 0.3,
        },
      )
      await postRecord(me, worked.projectId, '2026-05-11')

      const withActual = await json(editor).post('/api/assignments', {
        projectId: other.projectId,
        taskId: other.taskIds[0],
        memberId,
        monthlyValues: {},
        actualMonthlyValues: { '2026-05': 0.2 },
      })
      expect(withActual.statusCode).toBe(400)

      const planOnly = await json(editor).post('/api/assignments', {
        projectId: other.projectId,
        taskId: other.taskIds[0],
        memberId,
        monthlyValues: { '2026-05': 0.2 },
      })
      expect(planOnly.statusCode).toBe(201)
      // 計画はあるが時間の無い案件の行には、再集計で 0 が入る
      const rows = await actualsOf(memberId)
      expect(
        rows.find((r) => r.id === planOnly.json().id)?.actual_monthly_values,
      ).toEqual({ '2026-05': 0 })
    })

    it('計画値を変えると、日次管理の月の按分が変わる', async () => {
      const editor = await makePerson('editor')
      const me = await makePerson('viewer')
      const memberId = me.memberId as string
      const { projectId, taskIds } = await makeProject(2)
      const rowA = await makeAssignment(
        projectId,
        taskIds[0] as string,
        memberId,
        {
          '2026-05': 0.5,
        },
      )
      const rowB = await makeAssignment(
        projectId,
        taskIds[1] as string,
        memberId,
        {
          '2026-05': 0.5,
        },
      )
      // 8時間×2日 = 0.10人月 → 0.05 / 0.05
      await postRecord(me, projectId, '2026-05-11')
      await postRecord(me, projectId, '2026-05-12')

      const res = await json(editor).patch(`/api/assignments/${rowA}`, {
        monthlyValues: { '2026-05': 0.3 },
      })
      expect(res.statusCode).toBe(200)

      // 0.10 を 0.3 : 0.5 で按分 → 3.75 と 6.25 → 0.04 / 0.06
      const rows = new Map((await actualsOf(memberId)).map((r) => [r.id, r]))
      expect(rows.get(rowA)?.actual_monthly_values).toEqual({ '2026-05': 0.04 })
      expect(rows.get(rowB)?.actual_monthly_values).toEqual({ '2026-05': 0.06 })

      // 計画のある行を消すと、残った行へ寄る
      expect(
        (await json(editor).delete(`/api/assignments/${rowA}`)).statusCode,
      ).toBe(204)
      expect((await actualsOf(memberId))[0]?.actual_monthly_values).toEqual({
        '2026-05': 0.1,
      })
    })

    it('計画外だった案件に計画値を入れると、実績が計画のある行へ移り、計画外の行は消える', async () => {
      const editor = await makePerson('editor')
      const me = await makePerson('viewer')
      const memberId = me.memberId as string
      const { projectId, taskIds } = await makeProject(1)
      const created = await postRecord(me, projectId, '2026-05-11')
      const unplannedRowId = created.json().assignments[0].id as string

      const planned = await json(editor).post('/api/assignments', {
        projectId,
        taskId: taskIds[0],
        memberId,
        monthlyValues: { '2026-05': 0.2 },
      })
      expect(planned.statusCode).toBe(201)

      const rows = await actualsOf(memberId)
      expect(rows.map((r) => r.id)).not.toContain(unplannedRowId)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        id: planned.json().id,
        actual_monthly_values: { '2026-05': 0.05 },
      })
      // 再集計の監査証跡に、計画を変えた人が残る
      const logs = await pool.query(
        `SELECT actor_id, action FROM audit_logs WHERE entity = 'assignments' AND entity_id = $1 AND action = 'delete'`,
        [unplannedRowId],
      )
      expect(logs.rows).toEqual([{ actor_id: editor.userId, action: 'delete' }])
    })
  })

  describe('T17: 月次締め・締め解除・換算の設定変更', () => {
    const closeEvent = (month: string, action: 'close' | 'reopen') => ({
      month,
      action,
      reason: action === 'reopen' ? 'テストのため解除' : null,
      occurredAt: new Date().toISOString(),
      actorName: null,
    })

    it('締める直前に未反映の枠を実績へ入れてから凍結し、解除すると再び反映する', async () => {
      const manager = await makePerson('manager')
      const memberId = await makeMember()
      const { projectId, taskIds } = await makeProject(1)
      const row = await makeAssignment(
        projectId,
        taskIds[0] as string,
        memberId,
        {
          '2026-02': 1,
        },
      )
      // 直接入れた（まだ月次実績へ反映していない）枠
      await insertProjectRecord(memberId, projectId, '2026-02-10', 540, 1020)
      expect((await actualsOf(memberId))[0]?.actual_monthly_values).toEqual({})

      const closed = await json(manager).post(
        '/api/monthlyCloseEvents',
        closeEvent('2026-02', 'close'),
      )
      expect(closed.statusCode).toBe(201)
      expect((await actualsOf(memberId))[0]?.actual_monthly_values).toEqual({
        '2026-02': 0.05,
      })
      expect(await isOwned(memberId, '2026-02')).toBe(true)

      // 締めている間に枠が増えても、月次実績は変わらない
      await insertProjectRecord(memberId, projectId, '2026-02-12', 540, 1020)
      await reconcile(memberId, '2026-02')
      expect((await actualsOf(memberId))[0]?.actual_monthly_values).toEqual({
        '2026-02': 0.05,
      })

      const reopened = await json(manager).post(
        '/api/monthlyCloseEvents',
        closeEvent('2026-02', 'reopen'),
      )
      expect(reopened.statusCode).toBe(201)
      const [stored] = (await actualsOf(memberId)).filter((r) => r.id === row)
      expect(stored?.actual_monthly_values).toEqual({ '2026-02': 0.1 })
    })

    it('換算の設定を変えると締め前の月だけ換算し直し、締め済み月の値は変わらない', async () => {
      const manager = await makePerson('manager')
      const memberId = await makeMember()
      const { projectId, taskIds } = await makeProject(1)
      await makeAssignment(projectId, taskIds[0] as string, memberId, {
        '2026-01': 1,
        '2026-05': 1,
      })
      await insertProjectRecord(memberId, projectId, '2026-01-13', 540, 1020)
      await insertProjectRecord(memberId, projectId, '2026-05-13', 540, 1020)
      await reconcile(memberId, '2026-05')
      expect(
        (
          await json(manager).post(
            '/api/monthlyCloseEvents',
            closeEvent('2026-01', 'close'),
          )
        ).statusCode,
      ).toBe(201)
      expect((await actualsOf(memberId))[0]?.actual_monthly_values).toEqual({
        '2026-01': 0.05,
        '2026-05': 0.05,
      })

      try {
        // 月の稼働日数を20→10日にすると、同じ時間が倍の人月になる
        const patched = await json(manager).patch('/api/appSettings', {
          workdaysPerMonth: 10,
        })
        expect(patched.statusCode).toBe(200)
        expect((await actualsOf(memberId))[0]?.actual_monthly_values).toEqual({
          '2026-01': 0.05,
          '2026-05': 0.1,
        })
        // 換算に関係しない設定の変更では再集計しない（監査証跡が増えない）
        const before = await pool.query(
          `SELECT count(*)::int AS n FROM audit_logs WHERE entity = 'assignments'`,
        )
        await json(manager).patch('/api/appSettings', {
          orgLevel1Label: '本部',
        })
        const after = await pool.query(
          `SELECT count(*)::int AS n FROM audit_logs WHERE entity = 'assignments'`,
        )
        expect(after.rows[0].n).toBe(before.rows[0].n)
      } finally {
        await json(manager).patch('/api/appSettings', { workdaysPerMonth: 20 })
        await pool.query(`DELETE FROM app_settings WHERE id = 1`)
      }
      expect((await actualsOf(memberId))[0]?.actual_monthly_values).toEqual({
        '2026-01': 0.05,
        '2026-05': 0.05,
      })
    })
  })

  // ───────────────────────── レビュー指摘の回帰（秘匿・堅牢性） ─────────────────────────

  describe('メモの秘匿: 応答の違いやエラーから本文を確かめられない', () => {
    it('反証: 代理入力者が本人のメモと同じ文字列を送っても通さない（一致の有無を応答で教えない）', async () => {
      const owner = await makePerson('viewer')
      const proxy = await makePerson('manager')
      const created = await api(owner).post({
        memberId: owner.memberId,
        projectId: null,
        workDate: '2026-05-18',
        startMinute: 540,
        endMinute: 600,
        note: '当てられてはいけない本文',
      })
      const id = created.json().record.id as string

      const guessRight = await api(proxy).patch(id, {
        note: '当てられてはいけない本文',
      })
      const guessWrong = await api(proxy).patch(id, { note: '別の文字列' })

      expect(guessRight.statusCode).toBe(403)
      expect(guessWrong.statusCode).toBe(403)
      expect(guessRight.body).toBe(guessWrong.body)
    })

    it('メモに NUL 文字は入れられない（保存時のエラーにせず 400）', async () => {
      const me = await makePerson('viewer')
      const base = {
        memberId: me.memberId,
        projectId: null,
        workDate: '2026-05-18',
        startMinute: 540,
        endMinute: 600,
      }
      expect(
        (await api(me).post({ ...base, note: '前\u0000後' })).statusCode,
      ).toBe(400)
      const created = await api(me).post(base)
      expect(
        (
          await api(me).patch(created.json().record.id, {
            note: '前\u0000後',
          })
        ).statusCode,
      ).toBe(400)
    })

    it('反証: 保存時に想定外のDBエラーが起きても、応答にメモの本文もSQLも出ない', async () => {
      const me = await makePerson('viewer')
      await pool.query(`
        CREATE FUNCTION daily_records_test_fail() RETURNS trigger AS $$
        BEGIN RAISE EXCEPTION 'テスト用の想定外エラー'; END; $$ LANGUAGE plpgsql;
        CREATE TRIGGER daily_records_test_fail BEFORE INSERT ON daily_records
          FOR EACH ROW EXECUTE FUNCTION daily_records_test_fail();
      `)
      try {
        const res = await api(me).post({
          memberId: me.memberId,
          projectId: null,
          workDate: '2026-05-18',
          startMinute: 540,
          endMinute: 600,
          note: 'エラー応答に出てはいけない本文',
        })
        expect(res.statusCode).toBe(500)
        expect(res.json()).toEqual({ error: '作業記録を保存できませんでした' })
        expect(res.body).not.toContain('エラー応答に出てはいけない本文')
        expect(res.body.toLowerCase()).not.toContain('insert')
      } finally {
        await pool.query(`
          DROP TRIGGER daily_records_test_fail ON daily_records;
          DROP FUNCTION daily_records_test_fail();
        `)
      }
    })
  })

  describe('計画外作業タスクの種別はサーバーだけが決める', () => {
    it('クライアントは systemKind を付けられず、外せず、計画外作業タスクの下へ動かせない', async () => {
      const editor = await makePerson('editor')
      const me = await makePerson('viewer')
      const { projectId, taskIds, code } = await makeProject(1)
      const created = await postRecord(me, projectId, '2026-05-11')
      const unplannedTaskId = created.json().projects[0].id as string

      // 付けられない
      const forged = await json(editor).post('/api/projects', {
        code: `${code}-77`,
        name: '偽の計画外作業',
        parentId: null,
        level: 0,
        status: 'active',
        confidence: null,
        systemKind: 'unplanned_work',
      })
      expect(forged.statusCode).toBe(201)
      expect(forged.json().systemKind).toBeNull()

      // 外せない（外せると次の再集計で2つ目が作られる）
      const stripped = await json(editor).patch(
        `/api/projects/${unplannedTaskId}`,
        { systemKind: null, name: '改名は許す' },
      )
      expect(stripped.statusCode).toBe(200)
      expect(stripped.json()).toMatchObject({
        systemKind: 'unplanned_work',
        name: '改名は許す',
      })

      // 既存のタスクを計画外作業タスクの下へ動かせない
      const moved = await json(editor).patch(`/api/projects/${taskIds[0]}`, {
        parentId: unplannedTaskId,
      })
      expect(moved.statusCode).toBe(400)
    })
  })

  describe('再集計の堅牢性', () => {
    it('反証: 呼び出し側の持つ締め済み月が古くても、締めた月へは書かない（ロック後に確かめ直す）', async () => {
      const memberId = await makeMember()
      const { projectId, taskIds } = await makeProject(1)
      await makeAssignment(projectId, taskIds[0] as string, memberId, {
        '2025-08': 1,
      })
      await insertProjectRecord(memberId, projectId, '2025-08-05', 540, 1020)
      await closeMonth('2025-08')
      const { db } = await import('../../db/client.js')
      const { reconcileMemberMonth } = await import(
        '../../daily-records/reconcile.js'
      )

      // 「締める前に読んだ」古い情報（締め済み月なし）を渡す
      const diff = await db.transaction((tx) =>
        reconcileMemberMonth(tx, memberId, '2025-08', {
          asOf: '2026-06-15',
          settings: { hoursPerDay: 8, workdaysPerMonth: 20 },
          closedMonths: new Set(),
        }),
      )

      expect(diff.assignments).toEqual([])
      expect((await actualsOf(memberId))[0]?.actual_monthly_values).toEqual({})
    })

    it('1人分の再集計が失敗しても他の人の分は反映し、一覧の読込は止めない', async () => {
      const broken = await makePerson('viewer')
      const healthy = await makePerson('viewer')
      const { projectId, taskIds } = await makeProject(1)
      const brokenRow = await makeAssignment(
        projectId,
        taskIds[0] as string,
        broken.memberId as string,
        { '2026-04': 0.5 },
      )
      await makeAssignment(
        projectId,
        taskIds[0] as string,
        healthy.memberId as string,
        { '2026-04': 0.5 },
      )
      for (const person of [broken, healthy]) {
        await insertProjectRecord(
          person.memberId as string,
          projectId,
          '2026-04-07',
          540,
          1020,
        )
      }
      // broken の行だけ更新できないようにする
      await pool.query(`
        CREATE FUNCTION assignments_test_fail() RETURNS trigger AS $$
        BEGIN
          IF NEW.id = '${brokenRow}' THEN RAISE EXCEPTION 'テスト用の想定外エラー'; END IF;
          RETURN NEW;
        END; $$ LANGUAGE plpgsql;
        CREATE TRIGGER assignments_test_fail BEFORE UPDATE ON assignments
          FOR EACH ROW EXECUTE FUNCTION assignments_test_fail();
      `)
      const { reconcilePairs, ReconcileIncompleteError } = await import(
        '../../daily-records/reconcile-triggers.js'
      )
      try {
        const error = await reconcilePairs(
          [
            { memberId: broken.memberId as string, month: '2026-04' },
            { memberId: healthy.memberId as string, month: '2026-04' },
          ],
          { asOf: '2026-06-15' },
        ).catch((e: unknown) => e)

        expect(error).toBeInstanceOf(ReconcileIncompleteError)
        expect(
          (error as InstanceType<typeof ReconcileIncompleteError>).failed,
        ).toEqual([{ memberId: broken.memberId, month: '2026-04' }])
        // 文面に SQL やその引数を載せない
        expect(String((error as Error).message)).not.toMatch(/update|params/i)
        expect(
          (await actualsOf(healthy.memberId as string))[0]
            ?.actual_monthly_values,
        ).toEqual({ '2026-04': 0.05 })
        // 失敗した人の分は、枠も所有も巻き戻っている（途中まで書いた状態が残らない）
        expect(await isOwned(broken.memberId as string, '2026-04')).toBe(false)
      } finally {
        await pool.query(`
          DROP TRIGGER assignments_test_fail ON assignments;
          DROP FUNCTION assignments_test_fail();
        `)
      }
    })
  })

  describe('T15: 日付の変わり目（基準日を進めると前日の分が実績になる）', () => {
    const setToday = async (isoUtc: string) => {
      const { clock } = await import('../../daily-records/clock.js')
      const { resetReconcileCache } = await import(
        '../../daily-records/scheduler.js'
      )
      clock.now = () => new Date(isoUtc)
      resetReconcileCache()
    }
    const reconciledAsOf = async () =>
      (
        await pool.query(
          `SELECT reconciled_as_of::text AS d FROM daily_record_reconcile_state WHERE id = 1`,
        )
      ).rows[0]?.d as string | undefined

    afterAll(async () => {
      await setToday('2026-06-15T03:00:00.000Z')
    })

    it('今日の枠は予定のまま。日付が変わると、読込のときに実績へ反映される', async () => {
      const me = await makePerson('viewer')
      const memberId = me.memberId as string
      const { projectId, taskIds } = await makeProject(1)
      const row = await makeAssignment(
        projectId,
        taskIds[0] as string,
        memberId,
        {
          '2026-06': 1,
        },
      )
      // 今日（6/15）の枠 → 予定なので月次実績は変わらない
      const created = await postRecord(me, projectId, '2026-06-15')
      expect(created.json().assignments).toEqual([])
      expect(await isOwned(memberId, '2026-06')).toBe(false)

      // 6/16 になった。アサインの一覧を読むと、前日の分が実績として入っている
      await setToday('2026-06-16T03:00:00.000Z')
      const list = await json(me).get('/api/assignments')
      expect(list.statusCode).toBe(200)
      const mine = list.json().find((a: { id: string }) => a.id === row)
      expect(mine.actualMonthlyValues).toEqual({ '2026-06': 0.05 })
      expect(await isOwned(memberId, '2026-06')).toBe(true)
      expect(await reconciledAsOf()).toBe('2026-06-16')
    })

    it('止まっていた数日分を、次の読込でまとめて追いつく', async () => {
      const me = await makePerson('viewer')
      const memberId = me.memberId as string
      const { projectId, taskIds } = await makeProject(1)
      await makeAssignment(projectId, taskIds[0] as string, memberId, {
        '2026-06': 1,
      })
      // 6/16・17・18 の予定（今日は6/16）
      for (const day of ['16', '17', '18']) {
        expect(
          (await postRecord(me, projectId, `2026-06-${day}`)).statusCode,
        ).toBe(201)
      }
      expect((await actualsOf(memberId))[0]?.actual_monthly_values).toEqual({})

      // 3日間だれも読まず、6/19 に作業記録の一覧を開いた
      await setToday('2026-06-19T03:00:00.000Z')
      const list = await api(me).get(
        `/api/dailyRecords?memberId=${memberId}&from=2026-06-15&to=2026-06-21`,
      )
      expect(list.json().asOf).toBe('2026-06-19')
      expect((await actualsOf(memberId))[0]?.actual_monthly_values).toEqual({
        '2026-06': 0.15,
      })
    })

    it('反証: 追いつきを同時に2つ走らせても二重に書かず、2つ目は何もしない', async () => {
      const me = await makePerson('viewer')
      const memberId = me.memberId as string
      const { projectId, taskIds } = await makeProject(1)
      const row = await makeAssignment(
        projectId,
        taskIds[0] as string,
        memberId,
        {
          '2026-06': 1,
        },
      )
      await postRecord(me, projectId, '2026-06-19')
      await setToday('2026-06-20T03:00:00.000Z')
      const { catchUpReconcile } = await import(
        '../../daily-records/scheduler.js'
      )

      const counts = await Promise.all([
        catchUpReconcile('2026-06-20'),
        catchUpReconcile('2026-06-20'),
      ])

      expect(counts.filter((n) => n === 0)).toHaveLength(1)
      expect((await actualsOf(memberId))[0]?.actual_monthly_values).toEqual({
        '2026-06': 0.05,
      })
      const logs = await pool.query(
        `SELECT id FROM audit_logs WHERE entity = 'assignments' AND entity_id = $1`,
        [row],
      )
      expect(logs.rows).toHaveLength(1)
      // 反映済みの日付より前の基準日を渡しても巻き戻さない
      expect(await catchUpReconcile('2026-06-10')).toBe(0)
      expect(await reconciledAsOf()).toBe('2026-06-20')
    })

    it('日付が変わるときに、所有している月をすべて再集計する（取りこぼした計画変更を翌日までに直す）', async () => {
      const me = await makePerson('viewer')
      const memberId = me.memberId as string
      const { projectId, taskIds } = await makeProject(2)
      const rowA = await makeAssignment(
        projectId,
        taskIds[0] as string,
        memberId,
        {
          '2026-05': 0.5,
        },
      )
      await postRecord(me, projectId, '2026-05-11')
      // 再集計を通さずに計画の行が増えた（計画変更後の再集計が失敗した状況の再現）
      const rowB = await makeAssignment(
        projectId,
        taskIds[1] as string,
        memberId,
        {
          '2026-05': 0.5,
        },
      )
      const before = new Map((await actualsOf(memberId)).map((r) => [r.id, r]))
      expect(before.get(rowA)?.actual_monthly_values).toEqual({
        '2026-05': 0.05,
      })
      expect(before.get(rowB)?.actual_monthly_values).toEqual({})

      await setToday('2026-06-21T03:00:00.000Z')
      const { ensureReconciledUpTo } = await import(
        '../../daily-records/scheduler.js'
      )
      await ensureReconciledUpTo()

      // 0.05 を 0.5 : 0.5 で按分 → 2.5 と 2.5 → 端数は id の小さい行へ
      const after = new Map((await actualsOf(memberId)).map((r) => [r.id, r]))
      const values = [rowA, rowB]
        .sort()
        .map((id) => after.get(id)?.actual_monthly_values['2026-05'])
      expect(values).toEqual([0.03, 0.02])
    })

    it('公開API v1 とサーバーのアラート収集も、返す前に日付の変わり目まで追いつく（未認証では追いつかない）', async () => {
      const { generateApiKey, hashApiKey } = await import(
        '../../auth/api-key.js'
      )
      const key = generateApiKey()
      await pool.query(
        `INSERT INTO api_keys (name, key_hash) VALUES ('daily-catch-up', $1)`,
        [hashApiKey(key)],
      )
      const me = await makePerson('viewer')
      const memberId = me.memberId as string
      const { projectId } = await makeProject(1)
      // 今日（6/21）の枠 → 予定。計画の無い案件なので、実績になれば計画外稼働のアラートが出る
      const created = await postRecord(me, projectId, '2026-06-21')
      expect(created.json().assignments).toEqual([])

      // 6/22 になった
      await setToday('2026-06-22T03:00:00.000Z')
      // 未認証の公開APIは 401 で、追いつきを走らせない
      const unauthenticated = await app.inject({
        method: 'GET',
        url: '/api/v1/alerts',
      })
      expect(unauthenticated.statusCode).toBe(401)
      expect(await reconciledAsOf()).toBe('2026-06-21')
      expect(await actualsOf(memberId)).toHaveLength(0)

      // 認証つきの公開APIは、追いついてから返す（内部で追いつかない案件一覧で確かめる）
      const projectList = await app.inject({
        method: 'GET',
        url: '/api/v1/projects',
        headers: { 'x-api-key': key },
      })
      expect(projectList.statusCode).toBe(200)
      expect(await reconciledAsOf()).toBe('2026-06-22')
      const alerts = await app.inject({
        method: 'GET',
        url: '/api/v1/alerts',
        headers: { 'x-api-key': key },
      })
      expect(alerts.statusCode).toBe(200)
      expect(await reconciledAsOf()).toBe('2026-06-22')
      expect(alerts.body).toContain(`unplanned-work-${projectId}-${memberId}`)

      // サーバーのアラート収集（日次ダイジェスト）も同じ。もう1日進めて確かめる
      await postRecord(me, projectId, '2026-06-22')
      await setToday('2026-06-23T03:00:00.000Z')
      const { collectServerAlerts } = await import(
        '../../notifications/digest.js'
      )
      const collected = await collectServerAlerts(
        new Date('2026-06-23T03:00:00.000Z'),
      )
      expect(await reconciledAsOf()).toBe('2026-06-23')
      expect(
        collected.find(
          (a) => a.key === `unplanned-work-${projectId}-${memberId}`,
        )?.message,
      ).toContain('2026-06 0.10人月')
    })
  })

  // ───────────────────────── 既存の読み手・外部経路（DR-F06） ─────────────────────────

  describe('T19: 計画外作業タスクの保護と公開API v1', () => {
    it('計画外の実績が置かれている間は計画外作業タスクを消せず、子も足せない。実績が移れば消せる', async () => {
      const editor = await makePerson('editor')
      const me = await makePerson('viewer')
      const memberId = me.memberId as string
      const { projectId, taskIds, code } = await makeProject(1)
      const created = await postRecord(me, projectId, '2026-05-11')
      const unplannedTaskId = created.json().projects[0].id as string

      const blocked = await json(editor).delete(
        `/api/projects/${unplannedTaskId}`,
      )
      expect(blocked.statusCode).toBe(400)
      expect(blocked.json().error).toContain(
        '計画外の実績が記録されているため削除できません',
      )

      const child = await json(editor).post('/api/projects', {
        code: `${code}-99-01`,
        name: '子タスク',
        parentId: unplannedTaskId,
        level: 2,
        status: 'not_started',
        confidence: null,
      })
      expect(child.statusCode).toBe(400)
      expect(child.json().error).toBe(
        '自動作成の計画外作業タスクには子タスクを追加できません',
      )
      // 通常のタスクの下には従来どおり足せる
      const normalChild = await json(editor).post('/api/projects', {
        code: `${code}-01-01`,
        name: '子タスク',
        parentId: taskIds[0],
        level: 2,
        status: 'not_started',
        confidence: null,
      })
      expect(normalChild.statusCode).toBe(201)

      // 担当者に計画値が入ると実績が計画のある行へ移り、計画外作業タスクは空になって消せる
      const planned = await json(editor).post('/api/assignments', {
        projectId,
        taskId: normalChild.json().id,
        memberId,
        monthlyValues: { '2026-05': 0.2 },
      })
      expect(planned.statusCode).toBe(201)
      expect(
        (await json(editor).delete(`/api/projects/${unplannedTaskId}`))
          .statusCode,
      ).toBe(204)
    })

    it('公開API v1: タスク件数に計画外作業タスクを数えず、返す前に日付の変わり目まで追いつく', async () => {
      const { generateApiKey, hashApiKey } = await import(
        '../../auth/api-key.js'
      )
      const key = generateApiKey()
      await pool.query(
        `INSERT INTO api_keys (name, key_hash) VALUES ('daily-test', $1)`,
        [hashApiKey(key)],
      )
      const me = await makePerson('viewer')
      const { projectId } = await makeProject(2)
      // 計画が無い案件へ記録 → 計画外作業タスクができる（子は3つになる）
      const created = await postRecord(me, projectId, '2026-05-11')
      expect(created.json().projects).toHaveLength(1)

      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/projects',
        headers: { 'x-api-key': key },
      })
      expect(res.statusCode).toBe(200)
      const list = res.json().items as Array<{
        id: string
        taskCount: number
        completedTaskCount: number
      }>
      const summary = list.find((p) => p.id === projectId)
      expect(summary).toMatchObject({ taskCount: 2, completedTaskCount: 0 })
      // 仕様書の配信は認証もDBも要らない
      expect(
        (await app.inject({ method: 'GET', url: '/api/v1/openapi.yaml' }))
          .statusCode,
      ).toBe(200)
    })
  })

  describe('T21: 計画外稼働のアラート（サーバー側の収集）', () => {
    it('計画外の実績がある案件×担当者を知らせ、金額とメモを含めない。計画が入ると消える', async () => {
      const editor = await makePerson('editor')
      const me = await makePerson('viewer')
      const memberId = me.memberId as string
      const { projectId, taskIds, code } = await makeProject(1)
      const res = await api(me).post({
        memberId,
        projectId,
        workDate: '2026-05-11',
        startMinute: 540,
        endMinute: 1020,
        note: 'アラートに出てはいけないメモ',
      })
      expect(res.statusCode).toBe(201)
      const { collectServerAlerts } = await import(
        '../../notifications/digest.js'
      )
      const key = `unplanned-work-${projectId}-${memberId}`

      const before = await collectServerAlerts(
        new Date('2026-06-15T03:00:00.000Z'),
      )
      const alert = before.find((a) => a.key === key)
      expect(alert).toMatchObject({
        severity: 'warning',
        category: '要員',
        href: `/assignment?projectId=${projectId}`,
      })
      expect(alert?.message).toContain(`${code} `)
      expect(alert?.message).toContain('2026-05 0.05人月（約8時間・換算）')
      expect(alert?.message).not.toMatch(/万円|円/)
      expect(JSON.stringify(before)).not.toContain(
        'アラートに出てはいけないメモ',
      )

      await json(editor).post('/api/assignments', {
        projectId,
        taskId: taskIds[0],
        memberId,
        monthlyValues: { '2026-05': 0.2 },
      })
      const after = await collectServerAlerts(
        new Date('2026-06-15T03:00:00.000Z'),
      )
      expect(after.find((a) => a.key === key)).toBeUndefined()
    })
  })

  // ここから先は全データを置き換える（インポート）ので、ファイルの最後に置く
  describe('T20: JSONエクスポート／インポート', () => {
    it('エクスポートにメモが出ず、往復で枠・所有が戻り、締め済み月の実績とユーザーが変わらない', async () => {
      // 以前のテストのデータ（直接SQLで入れた行など）を片づけ、検証用の最小構成だけにする
      await pool.query(
        `TRUNCATE TABLE members, projects, monthly_close_events, app_settings, daily_record_reconcile_state CASCADE`,
      )
      const { resetReconcileCache } = await import(
        '../../daily-records/scheduler.js'
      )
      resetReconcileCache()

      const admin = await makePerson('admin', false)
      const manager = await makePerson('manager', false)
      const usersBefore = (
        await pool.query(`SELECT count(*)::int AS n FROM users`)
      ).rows[0].n

      // 業務データはAPIで作る（エクスポートの形がクライアントのスキーマに合う行にする）
      const member = await json(admin).post('/api/members', {
        name: '往復 太郎',
        sectionId: null,
        role: 'エンジニア',
        isActive: true,
        techTagIds: [],
        startDate: null,
        endDate: null,
        unitPriceHistory: [],
      })
      expect(member.statusCode).toBe(201)
      const memberId = member.json().id as string
      const ownerUser = await pool.query(
        `INSERT INTO users (email, name, role, member_id) VALUES ('roundtrip@daily.test', '往復 太郎', 'viewer', $1) RETURNING id`,
        [memberId],
      )
      const { signAccessToken } = await import('../../auth/jwt.js')
      const owner: Person = {
        memberId,
        userId: ownerUser.rows[0].id,
        name: '往復 太郎',
        token: await signAccessToken({
          sub: ownerUser.rows[0].id,
          email: 'roundtrip@daily.test',
          role: 'viewer',
        }),
      }
      const project = await json(admin).post('/api/projects', {
        code: 'R001',
        name: '往復案件',
        parentId: null,
        level: 0,
        status: 'active',
        confidence: null,
      })
      expect(project.statusCode).toBe(201)
      const projectId = project.json().id as string
      const task = await json(admin).post('/api/projects', {
        code: 'R001-01',
        name: '設計',
        parentId: projectId,
        level: 1,
        status: 'not_started',
        confidence: null,
      })
      const assignment = await json(admin).post('/api/assignments', {
        projectId,
        taskId: task.json().id,
        memberId,
        monthlyValues: { '2026-03': 0.5, '2026-05': 0.5 },
      })
      expect(assignment.statusCode).toBe(201)
      const assignmentId = assignment.json().id as string

      // 3月（あとで締める）と5月に8時間ずつ。5月の枠にはメモ。未分類と予定の枠も1つずつ
      await postRecord(owner, projectId, '2026-03-10')
      const noted = await api(owner).post({
        memberId,
        projectId,
        workDate: '2026-05-12',
        startMinute: 540,
        endMinute: 1020,
        note: 'エクスポートに出てはいけない日記',
      })
      expect(noted.statusCode).toBe(201)
      await api(owner).post({
        memberId,
        projectId: null,
        workDate: '2026-05-13',
        startMinute: 540,
        endMinute: 600,
      })
      await postRecord(owner, projectId, '2026-07-01')
      expect(
        (
          await json(manager).post('/api/monthlyCloseEvents', {
            month: '2026-03',
            action: 'close',
            reason: null,
            occurredAt: new Date().toISOString(),
            actorName: null,
          })
        ).statusCode,
      ).toBe(201)
      // 締めた後で換算の設定を変える: 3月は 0.05 のまま、5月は 0.10 になる。
      // インポートが実績を計算し直してしまうと、3月が 0.10 に変わって検出できる
      await json(manager).patch('/api/appSettings', { workdaysPerMonth: 10 })
      const readActuals = async () =>
        (
          await pool.query(
            `SELECT actual_monthly_values FROM assignments WHERE id = $1`,
            [assignmentId],
          )
        ).rows[0]?.actual_monthly_values
      expect(await readActuals()).toEqual({ '2026-03': 0.05, '2026-05': 0.1 })
      const snapshot = async () => ({
        records: (
          await pool.query(
            `SELECT id, member_id, project_id, work_date::text, start_minute, end_minute, entered_by_name, entered_as_proxy
             FROM daily_records ORDER BY work_date, start_minute`,
          )
        ).rows,
        owned: (
          await pool.query(
            `SELECT member_id, month FROM daily_record_managed_months ORDER BY month`,
          )
        ).rows,
      })
      const before = await snapshot()
      expect(before.records).toHaveLength(4)
      expect(before.owned.map((o) => o.month)).toEqual(['2026-03', '2026-05'])

      // ── エクスポート
      const exported = await json(admin).get('/api/database/export')
      expect(exported.statusCode).toBe(200)
      expect(exported.body).not.toContain('エクスポートに出てはいけない日記')
      expect(exported.body).not.toContain('noteAuthorUserId')
      const data = exported.json()
      expect(data.dailyRecords).toHaveLength(4)
      for (const record of data.dailyRecords) {
        expect(Object.hasOwn(record, 'note')).toBe(false)
        expect(Object.hasOwn(record, 'enteredByUserId')).toBe(false)
      }
      // 管理者以外はエクスポートできない
      expect((await json(manager).get('/api/database/export')).statusCode).toBe(
        403,
      )

      // ── インポート（全置換）
      const imported = await json(admin).post('/api/database/import', data)
      expect(imported.statusCode).toBe(204)

      const after = await snapshot()
      expect(after.records).toEqual(before.records)
      expect(after.owned).toEqual(before.owned)
      // メモは戻らない（エクスポートに含めないため）
      expect(
        (
          await pool.query(
            `SELECT count(*)::int AS n FROM daily_records WHERE note IS NOT NULL`,
          )
        ).rows[0].n,
      ).toBe(0)
      // 締め済み月（3月）の実績はエクスポートの値のまま
      expect(await readActuals()).toEqual({ '2026-03': 0.05, '2026-05': 0.1 })
      // インポートでユーザーが消えない（TRUNCATE CASCADE の巻き込みの回帰）
      expect(
        (await pool.query(`SELECT count(*)::int AS n FROM users`)).rows[0].n,
      ).toBe(usersBefore + 1)

      // インポートの後の読込で追いついても、値は変わらない。本人は自分の枠を読める
      const list = await json(owner).get('/api/assignments')
      expect(
        list.json().find((a: { id: string }) => a.id === assignmentId)
          .actualMonthlyValues,
      ).toEqual({ '2026-03': 0.05, '2026-05': 0.1 })
      const mine = await api(owner).get(
        `/api/dailyRecords?memberId=${memberId}&from=2026-05-01&to=2026-05-31`,
      )
      expect(mine.json().records).toHaveLength(2)
      expect(mine.body).not.toContain('エクスポートに出てはいけない日記')
      // 重なりの禁止はインポート後も効いている
      expect(
        (await postRecord(owner, projectId, '2026-05-12')).statusCode,
      ).toBe(409)
    })

    it('作業記録を含まない（古い形式の）エクスポートも取り込める', async () => {
      const admin = await makePerson('admin', false)
      const exported = await json(admin).get('/api/database/export')
      const data = exported.json()
      delete data.dailyRecords
      expect(
        (await json(admin).post('/api/database/import', data)).statusCode,
      ).toBe(204)
      expect(
        (await pool.query(`SELECT count(*)::int AS n FROM daily_records`))
          .rows[0].n,
      ).toBe(0)
      expect(
        (
          await pool.query(
            `SELECT count(*)::int AS n FROM daily_record_managed_months`,
          )
        ).rows[0].n,
      ).toBe(0)
    })
  })
})
