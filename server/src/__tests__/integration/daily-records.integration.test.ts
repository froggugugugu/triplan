import { fileURLToPath } from 'node:url'
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/**
 * 日次の作業記録の実Postgres統合テスト（Testcontainers）。
 *
 * CHECK制約・部分unique・排他制約は、モックでは確かめられない。とくに排他制約
 * （同じ担当者の枠は重ならない。D20）はbtree_gist拡張に依るため、実DBで作成できること
 * 自体を確かめる。
 */
describe('daily records integration (Testcontainers postgres:16-alpine)', () => {
  let container: StartedPostgreSqlContainer
  let pool: Pool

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
  }, 120_000)

  afterAll(async () => {
    await pool?.end()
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
})
