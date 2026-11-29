import { describe, expect, it } from 'vitest'
import {
  DailyRecordExportSchema,
  DailyRecordInputSchema,
  DailyRecordSchema,
  DEFAULT_RECORD_MINUTES,
  MAX_RECORD_SPAN_MINUTES,
  MINUTES_PER_DAY,
  NOTE_MAX_LENGTH,
  RECORD_SNAP_MINUTES,
} from '../daily-record'
import { DatabaseSchema } from '../database'
import { ProjectSchema } from '../project'

const uuid = () => crypto.randomUUID()

function input(overrides: Record<string, unknown> = {}) {
  return {
    memberId: uuid(),
    projectId: uuid(),
    workDate: '2026-11-30',
    startMinute: 540,
    endMinute: 600,
    ...overrides,
  }
}

describe('DailyRecord の定数', () => {
  it('15分スナップ・1日1440分・既定1時間・メモ4000文字・上限31日である', () => {
    expect(RECORD_SNAP_MINUTES).toBe(15)
    expect(MINUTES_PER_DAY).toBe(1440)
    expect(DEFAULT_RECORD_MINUTES).toBe(60)
    expect(NOTE_MAX_LENGTH).toBe(4000)
    expect(MAX_RECORD_SPAN_MINUTES).toBe(1440 * 31)
  })
})

describe('DailyRecordInputSchema', () => {
  it('通常の枠を受理する', () => {
    expect(DailyRecordInputSchema.safeParse(input()).success).toBe(true)
  })

  it('projectId が null（未分類）を受理する', () => {
    expect(
      DailyRecordInputSchema.safeParse(input({ projectId: null })).success,
    ).toBe(true)
  })

  it('終了が24:00ちょうど（endMinute=1440）を受理する', () => {
    expect(
      DailyRecordInputSchema.safeParse(
        input({ startMinute: 1380, endMinute: 1440 }),
      ).success,
    ).toBe(true)
  })

  it('日付をまたぐ枠（endMinute が1440超）を受理する', () => {
    expect(
      DailyRecordInputSchema.safeParse(
        input({ startMinute: 1320, endMinute: 1560 }),
      ).success,
    ).toBe(true)
  })

  it('境界値: 長さがちょうど31日を受理する', () => {
    expect(
      DailyRecordInputSchema.safeParse(
        input({ startMinute: 0, endMinute: MAX_RECORD_SPAN_MINUTES }),
      ).success,
    ).toBe(true)
  })

  it('反証: 長さが31日を15分でも超える枠は拒否する', () => {
    expect(
      DailyRecordInputSchema.safeParse(
        input({ startMinute: 0, endMinute: MAX_RECORD_SPAN_MINUTES + 15 }),
      ).success,
    ).toBe(false)
  })

  it('反証: 15分刻みでない開始・終了を拒否する', () => {
    expect(
      DailyRecordInputSchema.safeParse(input({ startMinute: 545 })).success,
    ).toBe(false)
    expect(
      DailyRecordInputSchema.safeParse(input({ endMinute: 601 })).success,
    ).toBe(false)
  })

  it('反証: 開始が24:00（1440）以上は拒否する（翌日の枠として作る）', () => {
    expect(
      DailyRecordInputSchema.safeParse(
        input({ startMinute: 1440, endMinute: 1500 }),
      ).success,
    ).toBe(false)
  })

  it('反証: 開始が負の値を拒否する', () => {
    expect(
      DailyRecordInputSchema.safeParse(input({ startMinute: -15 })).success,
    ).toBe(false)
  })

  it('反証: 終了が開始と同じ・開始より前の枠を拒否する', () => {
    expect(
      DailyRecordInputSchema.safeParse(
        input({ startMinute: 600, endMinute: 600 }),
      ).success,
    ).toBe(false)
    expect(
      DailyRecordInputSchema.safeParse(
        input({ startMinute: 600, endMinute: 540 }),
      ).success,
    ).toBe(false)
  })

  it('メモは4000文字まで受理し、4001文字は拒否する', () => {
    expect(
      DailyRecordInputSchema.safeParse(
        input({ note: 'あ'.repeat(NOTE_MAX_LENGTH) }),
      ).success,
    ).toBe(true)
    expect(
      DailyRecordInputSchema.safeParse(
        input({ note: 'あ'.repeat(NOTE_MAX_LENGTH + 1) }),
      ).success,
    ).toBe(false)
  })

  it('反証: 存在しない日付を拒否する', () => {
    expect(
      DailyRecordInputSchema.safeParse(input({ workDate: '2026-02-30' }))
        .success,
    ).toBe(false)
  })
})

describe('DailyRecordSchema（サーバー応答）', () => {
  const record = {
    id: uuid(),
    memberId: uuid(),
    projectId: null,
    workDate: '2026-11-30',
    startMinute: 540,
    endMinute: 600,
    canReadNote: false,
    enteredByName: null,
    enteredAsProxy: false,
    createdAt: '2026-11-30T00:00:00.000Z',
    updatedAt: '2026-11-30T00:00:00.000Z',
  }

  it('メモが欠落した応答（読めない利用者向け）を受理する', () => {
    expect(DailyRecordSchema.safeParse(record).success).toBe(true)
  })

  it('メモ付きの応答を受理する', () => {
    expect(
      DailyRecordSchema.safeParse({
        ...record,
        note: 'PR #41',
        canReadNote: true,
      }).success,
    ).toBe(true)
  })
})

describe('DailyRecordExportSchema（JSON エクスポート）', () => {
  it('反証: メモと canReadNote を出力から落とす', () => {
    const parsed = DailyRecordExportSchema.parse({
      id: uuid(),
      memberId: uuid(),
      projectId: null,
      workDate: '2026-11-30',
      startMinute: 540,
      endMinute: 600,
      note: '秘密のメモ',
      canReadNote: true,
      enteredByName: null,
      enteredAsProxy: false,
      createdAt: '2026-11-30T00:00:00.000Z',
      updatedAt: '2026-11-30T00:00:00.000Z',
    })
    expect(parsed).not.toHaveProperty('note')
    expect(parsed).not.toHaveProperty('canReadNote')
  })
})

describe('既存スキーマとの後方互換', () => {
  it('systemKind を持たない既存の Project をパースできる', () => {
    const parsed = ProjectSchema.parse({
      id: uuid(),
      code: 'P001',
      name: '既存案件',
      parentId: null,
      level: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    expect(parsed.systemKind).toBeUndefined()
  })

  it('systemKind に unplanned_work を受理し、未知の値は拒否する', () => {
    const base = {
      id: uuid(),
      code: 'P001-UP',
      name: '計画外作業',
      parentId: uuid(),
      level: 1,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    }
    expect(
      ProjectSchema.safeParse({ ...base, systemKind: 'unplanned_work' })
        .success,
    ).toBe(true)
    expect(
      ProjectSchema.safeParse({ ...base, systemKind: 'other' }).success,
    ).toBe(false)
  })

  it('dailyRecords を持たない既存の Database をパースでき、持つ場合も受理する', () => {
    const base = {
      version: '1.0.0',
      fiscalYear: 2026,
      projects: [],
      members: [],
      assignments: [],
      metadata: {
        lastModified: '2026-01-01T00:00:00.000Z',
        createdBy: 'test',
        version: '1.0.0',
      },
    }
    expect(DatabaseSchema.safeParse(base).success).toBe(true)
    expect(
      DatabaseSchema.safeParse({
        ...base,
        dailyRecords: [
          {
            id: uuid(),
            memberId: uuid(),
            projectId: null,
            workDate: '2026-11-30',
            startMinute: 0,
            endMinute: 60,
            enteredByName: null,
            enteredAsProxy: false,
            createdAt: '2026-11-30T00:00:00.000Z',
            updatedAt: '2026-11-30T00:00:00.000Z',
          },
        ],
      }).success,
    ).toBe(true)
  })
})
