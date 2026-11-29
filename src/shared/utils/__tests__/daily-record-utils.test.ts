import { describe, expect, it } from 'vitest'
import type { AssignmentEntry } from '@/shared/types/assignment'
import type { DailyRecordExport } from '@/shared/types/daily-record'
import { MAX_RECORD_SPAN_MINUTES } from '@/shared/types/daily-record'
import {
  apportionByPlan,
  computeMonthlyActualsFromRecords,
  findOverlappingRecord,
  getBusinessDate,
  getRecordMonths,
  isActualDate,
  isDailyManagedMonth,
  type MonthlyActualsInput,
  recordsOverlap,
  splitRecordByDay,
  sumActualMinutesByProject,
  toAbsoluteRange,
  toManMonthsFromMinutes,
} from '../daily-record-utils'

const MEMBER = '00000000-0000-4000-8000-0000000000a1'
const OTHER_MEMBER = '00000000-0000-4000-8000-0000000000a2'
const P1 = '00000000-0000-4000-8000-000000000101'
const P2 = '00000000-0000-4000-8000-000000000102'
const T1 = '00000000-0000-4000-8000-000000000201'
const T2 = '00000000-0000-4000-8000-000000000202'
const T_UNPLANNED = '00000000-0000-4000-8000-000000000299'

const SETTINGS = { hoursPerDay: 8, workdaysPerMonth: 20 }

let seq = 0
function rec(overrides: Partial<DailyRecordExport> = {}): DailyRecordExport {
  seq += 1
  return {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
    memberId: MEMBER,
    projectId: P1,
    workDate: '2026-11-10',
    startMinute: 540,
    endMinute: 600,
    enteredByName: null,
    enteredAsProxy: false,
    createdAt: '2026-11-10T00:00:00.000Z',
    updatedAt: '2026-11-10T00:00:00.000Z',
    ...overrides,
  }
}

function row(
  id: string,
  overrides: Partial<AssignmentEntry> = {},
): AssignmentEntry {
  return {
    id,
    projectId: P1,
    taskId: T1,
    memberId: MEMBER,
    monthlyValues: {},
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...overrides,
  } as AssignmentEntry
}

// ---------------------------------------------------------------------------
// T7: 日付・集計系
// ---------------------------------------------------------------------------

describe('splitRecordByDay', () => {
  it.each([
    {
      name: '0:00 開始の1時間',
      r: { workDate: '2026-11-10', startMinute: 0, endMinute: 60 },
      want: [{ date: '2026-11-10', minutes: 60 }],
    },
    {
      name: '24:00 ちょうどで終わる枠は翌日に0分を作らない',
      r: { workDate: '2026-11-10', startMinute: 1380, endMinute: 1440 },
      want: [{ date: '2026-11-10', minutes: 60 }],
    },
    {
      name: '22:00〜翌2:00 は2日に120分ずつ',
      r: { workDate: '2026-11-10', startMinute: 1320, endMinute: 1560 },
      want: [
        { date: '2026-11-10', minutes: 120 },
        { date: '2026-11-11', minutes: 120 },
      ],
    },
    {
      name: '3/31 22:00〜4/1 2:00 は暦月・年度をまたぐ',
      r: { workDate: '2026-03-31', startMinute: 1320, endMinute: 1560 },
      want: [
        { date: '2026-03-31', minutes: 120 },
        { date: '2026-04-01', minutes: 120 },
      ],
    },
    {
      name: '数日にまたがる枠（12/31 12:00〜1/2 6:00）',
      r: {
        workDate: '2026-12-31',
        startMinute: 720,
        endMinute: 2 * 1440 + 360,
      },
      want: [
        { date: '2026-12-31', minutes: 720 },
        { date: '2027-01-01', minutes: 1440 },
        { date: '2027-01-02', minutes: 360 },
      ],
    },
    {
      name: '閏年の2/28〜3/1',
      r: {
        workDate: '2028-02-28',
        startMinute: 1380,
        endMinute: 2 * 1440 + 60,
      },
      want: [
        { date: '2028-02-28', minutes: 60 },
        { date: '2028-02-29', minutes: 1440 },
        { date: '2028-03-01', minutes: 60 },
      ],
    },
  ])('$name', ({ r, want }) => {
    expect(splitRecordByDay(r)).toEqual(want)
  })

  it('上限ちょうど（31日）の枠は31日分に分かれ、合計が長さと一致する', () => {
    const pieces = splitRecordByDay({
      workDate: '2026-11-01',
      startMinute: 0,
      endMinute: MAX_RECORD_SPAN_MINUTES,
    })
    expect(pieces).toHaveLength(31)
    expect(pieces.at(-1)?.date).toBe('2026-12-01')
    expect(pieces.reduce((s, p) => s + p.minutes, 0)).toBe(
      MAX_RECORD_SPAN_MINUTES,
    )
  })

  it('長さ0以下の枠は何も作らない', () => {
    expect(
      splitRecordByDay({
        workDate: '2026-11-10',
        startMinute: 60,
        endMinute: 60,
      }),
    ).toEqual([])
  })
})

describe('getRecordMonths', () => {
  it('分割した各日の暦月を返す', () => {
    expect(
      getRecordMonths({
        workDate: '2026-03-31',
        startMinute: 1320,
        endMinute: 1560,
      }),
    ).toEqual(new Set(['2026-03', '2026-04']))
  })
  it('月内の枠は1つ', () => {
    expect(
      getRecordMonths({
        workDate: '2026-11-10',
        startMinute: 0,
        endMinute: 1440,
      }),
    ).toEqual(new Set(['2026-11']))
  })
})

describe('isActualDate', () => {
  it.each([
    ['2026-11-09', true],
    ['2026-11-10', false],
    ['2026-11-11', false],
  ])('asOf=2026-11-10 で %s は実績=%s', (date, want) => {
    expect(isActualDate(date, '2026-11-10')).toBe(want)
  })
})

describe('sumActualMinutesByProject', () => {
  it('本人・当該月・実績日の案件枠だけを案件ごとに合計する', () => {
    const records = [
      rec({ workDate: '2026-11-09', startMinute: 540, endMinute: 600 }),
      rec({
        workDate: '2026-11-09',
        projectId: P2,
        startMinute: 600,
        endMinute: 630,
      }),
      rec({ workDate: '2026-11-08', startMinute: 540, endMinute: 660 }),
      // 未分類は数えない
      rec({ workDate: '2026-11-09', projectId: null }),
      // 予定（asOf 当日・翌日）は数えない
      rec({ workDate: '2026-11-10' }),
      rec({ workDate: '2026-11-11' }),
      // 他人の枠
      rec({ workDate: '2026-11-09', memberId: OTHER_MEMBER }),
      // 他月
      rec({ workDate: '2026-10-31', startMinute: 540, endMinute: 600 }),
    ]
    const got = sumActualMinutesByProject(
      records,
      MEMBER,
      '2026-11',
      '2026-11-10',
    )
    expect(got).toEqual(
      new Map([
        [P1, 180],
        [P2, 30],
      ]),
    )
  })

  it('月またぎの枠は当該月の部分だけを数える', () => {
    const r = rec({
      workDate: '2026-10-31',
      startMinute: 1320,
      endMinute: 1560,
    })
    expect(
      sumActualMinutesByProject([r], MEMBER, '2026-11', '2026-12-01'),
    ).toEqual(new Map([[P1, 120]]))
    expect(
      sumActualMinutesByProject([r], MEMBER, '2026-10', '2026-12-01'),
    ).toEqual(new Map([[P1, 120]]))
  })

  it('日をまたぐ枠は計上日ごとに予定／実績を判定する', () => {
    const r = rec({
      workDate: '2026-11-09',
      startMinute: 1320,
      endMinute: 1560,
    })
    // asOf=11-10 なら 11-09 の120分だけ実績、11-10 の120分は予定
    expect(
      sumActualMinutesByProject([r], MEMBER, '2026-11', '2026-11-10'),
    ).toEqual(new Map([[P1, 120]]))
  })

  it('asOf を1日進めると集計が変わる（日付の経過で予定が実績になる）', () => {
    const records = [rec({ workDate: '2026-11-10' })]
    expect(
      sumActualMinutesByProject(records, MEMBER, '2026-11', '2026-11-10').size,
    ).toBe(0)
    expect(
      sumActualMinutesByProject(records, MEMBER, '2026-11', '2026-11-11'),
    ).toEqual(new Map([[P1, 60]]))
  })
})

describe('isDailyManagedMonth', () => {
  it('案件枠の実績が1件でもあれば日次管理', () => {
    expect(isDailyManagedMonth(new Map([[P1, 15]]))).toBe(true)
  })
  it('空（予定だけ・未分類だけの月を集計した結果）は日次管理でない', () => {
    const records = [
      rec({ workDate: '2026-11-20' }),
      rec({ workDate: '2026-11-05', projectId: null }),
    ]
    const minutes = sumActualMinutesByProject(
      records,
      MEMBER,
      '2026-11',
      '2026-11-10',
    )
    expect(isDailyManagedMonth(minutes)).toBe(false)
  })
  it('0.00人月に丸まる15分の枠だけでも日次管理になる', () => {
    const minutes = new Map([[P1, 15]])
    expect(toManMonthsFromMinutes(15, SETTINGS)).toBe(0)
    expect(isDailyManagedMonth(minutes)).toBe(true)
  })
})

describe('toManMonthsFromMinutes', () => {
  it.each([
    // 8h×20日=9600分=1人月
    { minutes: 9600, settings: SETTINGS, want: 1 },
    { minutes: 0, settings: SETTINGS, want: 0 },
    // 7.5h×20日=9000分。45分=0.005人月ちょうど → 0.01（四捨五入）
    {
      minutes: 45,
      settings: { hoursPerDay: 7.5, workdaysPerMonth: 20 },
      want: 0.01,
    },
    // 30分=0.00333… → 0.00
    {
      minutes: 30,
      settings: { hoursPerDay: 7.5, workdaysPerMonth: 20 },
      want: 0,
    },
    // 設定値を変えると換算が変わる
    {
      minutes: 9600,
      settings: { hoursPerDay: 8, workdaysPerMonth: 16 },
      want: 1.25,
    },
  ])('$minutes 分 → $want 人月', ({ minutes, settings, want }) => {
    expect(toManMonthsFromMinutes(minutes, settings)).toBe(want)
  })

  it('月合計で1回だけ丸める（15分×10件を枠ごとに丸めた和とは一致しない）', () => {
    const perRecordRounded = Array.from({ length: 10 }, () =>
      toManMonthsFromMinutes(15, SETTINGS),
    ).reduce((s, v) => s + v, 0)
    expect(perRecordRounded).toBe(0)
    // 150分 / 9600 = 0.0156 → 0.02
    expect(toManMonthsFromMinutes(150, SETTINGS)).toBe(0.02)
  })
})

describe('getBusinessDate', () => {
  it('UTC 14:59 と 15:00（JST 23:59 と 0:00）で業務日付が変わる', () => {
    expect(
      getBusinessDate(new Date('2026-11-09T14:59:59Z'), 'Asia/Tokyo'),
    ).toBe('2026-11-09')
    expect(
      getBusinessDate(new Date('2026-11-09T15:00:00Z'), 'Asia/Tokyo'),
    ).toBe('2026-11-10')
  })
  it('タイムゾーンが違えば同じ瞬間でも日付が違う', () => {
    expect(getBusinessDate(new Date('2026-11-09T15:00:00Z'), 'UTC')).toBe(
      '2026-11-09',
    )
  })
})

// ---------------------------------------------------------------------------
// T8: 按分と月次反映の計画
// ---------------------------------------------------------------------------

describe('apportionByPlan', () => {
  it('合計が換算値と一致する（端数は最大剰余法）', () => {
    const got = apportionByPlan(1, [
      { id: 'a', plan: 0.3 },
      { id: 'b', plan: 0.3 },
      { id: 'c', plan: 0.3 },
    ])
    // 100単位を 1:1:1 → 33,33,33 と端数1を同点の id 昇順で a へ
    expect(got).toEqual(
      new Map([
        ['a', 0.34],
        ['b', 0.33],
        ['c', 0.33],
      ]),
    )
    const sum = [...got.values()].reduce((s, v) => s + Math.round(v * 100), 0)
    expect(sum).toBe(100)
  })

  it('端数が同点なら id の昇順で配る（入力順に依らない）', () => {
    const rows = [
      { id: 'c', plan: 0.5 },
      { id: 'a', plan: 0.5 },
    ]
    expect(apportionByPlan(0.01, rows)).toEqual(
      new Map([
        ['a', 0.01],
        ['c', 0],
      ]),
    )
  })

  it('端数の大きい行が優先される', () => {
    // 0.1 を 0.2:0.1 で → 10単位×2/3=6.67, ×1/3=3.33 → 7,3
    expect(
      apportionByPlan(0.1, [
        { id: 'a', plan: 0.1 },
        { id: 'b', plan: 0.2 },
      ]),
    ).toEqual(
      new Map([
        ['a', 0.03],
        ['b', 0.07],
      ]),
    )
  })

  it('行1件なら全量', () => {
    expect(apportionByPlan(0.37, [{ id: 'a', plan: 0.2 }])).toEqual(
      new Map([['a', 0.37]]),
    )
  })

  it('合計0なら全行0', () => {
    expect(
      apportionByPlan(0, [
        { id: 'a', plan: 0.2 },
        { id: 'b', plan: 0.5 },
      ]),
    ).toEqual(
      new Map([
        ['a', 0],
        ['b', 0],
      ]),
    )
  })

  it('入力順を入れ替えても同じ結果になる', () => {
    const rows = [
      { id: 'r1', plan: 0.13 },
      { id: 'r2', plan: 0.27 },
      { id: 'r3', plan: 0.27 },
      { id: 'r4', plan: 0.33 },
    ]
    const base = apportionByPlan(0.77, rows)
    const perms = [
      [3, 2, 1, 0],
      [1, 3, 0, 2],
      [2, 0, 3, 1],
    ]
    for (const p of perms) {
      const shuffled = p.map((i) => rows[i] as (typeof rows)[number])
      expect(apportionByPlan(0.77, shuffled)).toEqual(base)
    }
    const sum = [...base.values()].reduce((s, v) => s + Math.round(v * 100), 0)
    expect(sum).toBe(77)
  })
})

describe('computeMonthlyActualsFromRecords', () => {
  const MONTH = '2026-11'
  const AS_OF = '2026-12-01'

  function input(overrides: Partial<MonthlyActualsInput>): MonthlyActualsInput {
    return {
      memberId: MEMBER,
      month: MONTH,
      asOf: AS_OF,
      settings: SETTINGS,
      records: [],
      assignments: [],
      tasks: [
        { id: P1, parentId: null, systemKind: null },
        { id: T1, parentId: P1, systemKind: null },
        { id: T2, parentId: P1, systemKind: null },
        { id: T_UNPLANNED, parentId: P1, systemKind: 'unplanned_work' },
        { id: P2, parentId: null, systemKind: null },
      ],
      ...overrides,
    }
  }

  // 9600分=1人月なので、960分=0.1人月
  it('計画値の比で按分し、合計が換算値と一致する', () => {
    const got = computeMonthlyActualsFromRecords(
      input({
        records: [
          rec({ workDate: '2026-11-05', startMinute: 0, endMinute: 960 }),
        ],
        assignments: [
          row('a1', { taskId: T1, monthlyValues: { [MONTH]: 0.2 } }),
          row('a2', { taskId: T2, monthlyValues: { [MONTH]: 0.1 } }),
        ],
      }),
    )
    expect(got.set).toEqual(
      new Map([
        ['a1', 0.07],
        ['a2', 0.03],
      ]),
    )
    expect(got.remove.size).toBe(0)
    expect(got.unplanned).toEqual([])
  })

  it('既に同じ値を持つ行は set に含めない（差分だけ返す）', () => {
    const got = computeMonthlyActualsFromRecords(
      input({
        records: [
          rec({ workDate: '2026-11-05', startMinute: 0, endMinute: 960 }),
        ],
        assignments: [
          row('a1', {
            monthlyValues: { [MONTH]: 0.2 },
            actualMonthlyValues: { [MONTH]: 0.1 },
          }),
        ],
      }),
    )
    expect(got.set.size).toBe(0)
  })

  it('計画値のある行に時間が無ければ 0 を書く', () => {
    const got = computeMonthlyActualsFromRecords(
      input({
        records: [
          rec({
            projectId: P2,
            workDate: '2026-11-05',
            startMinute: 0,
            endMinute: 960,
          }),
        ],
        assignments: [
          row('a1', { monthlyValues: { [MONTH]: 0.5 } }),
          row('b1', {
            projectId: P2,
            taskId: P2,
            monthlyValues: { [MONTH]: 0.5 },
          }),
        ],
      }),
    )
    expect(got.set).toEqual(
      new Map([
        ['a1', 0],
        ['b1', 0.1],
      ]),
    )
  })

  it('計画値0の通常タスクに残る手入力キーは消す', () => {
    const got = computeMonthlyActualsFromRecords(
      input({
        records: [
          rec({ workDate: '2026-11-05', startMinute: 0, endMinute: 960 }),
        ],
        assignments: [
          row('a1', { monthlyValues: { [MONTH]: 0.5 } }),
          row('a2', {
            taskId: T2,
            monthlyValues: { '2026-10': 0.5 },
            actualMonthlyValues: { [MONTH]: 0.4 },
          }),
          // キーを持たない計画値0の行は remove に入れない
          row('a3', { taskId: T2, monthlyValues: {} }),
        ],
      }),
    )
    expect(got.set).toEqual(new Map([['a1', 0.1]]))
    expect(got.remove).toEqual(new Set(['a2']))
  })

  it('計画値がすべて0で計画外行が無ければ unplanned に積む', () => {
    const got = computeMonthlyActualsFromRecords(
      input({
        records: [
          rec({ workDate: '2026-11-05', startMinute: 0, endMinute: 960 }),
        ],
        assignments: [row('a1', { monthlyValues: { [MONTH]: 0 } })],
      }),
    )
    expect(got.unplanned).toEqual([{ projectId: P1, value: 0.1 }])
    expect(got.set.size).toBe(0)
  })

  it('アサイン行が1件も無い案件に時間があれば unplanned に積む', () => {
    const got = computeMonthlyActualsFromRecords(
      input({
        records: [
          rec({
            projectId: P2,
            workDate: '2026-11-05',
            startMinute: 0,
            endMinute: 960,
          }),
        ],
      }),
    )
    expect(got.unplanned).toEqual([{ projectId: P2, value: 0.1 }])
  })

  it('換算値が0.00に丸まるなら unplanned に積まない', () => {
    const got = computeMonthlyActualsFromRecords(
      input({
        records: [
          rec({ workDate: '2026-11-05', startMinute: 0, endMinute: 15 }),
        ],
      }),
    )
    expect(got.unplanned).toEqual([])
  })

  it('計画が無く計画外作業タスクの行があれば、そこへ換算値を書く', () => {
    const got = computeMonthlyActualsFromRecords(
      input({
        records: [
          rec({ workDate: '2026-11-05', startMinute: 0, endMinute: 960 }),
        ],
        assignments: [row('u1', { taskId: T_UNPLANNED })],
      }),
    )
    expect(got.set).toEqual(new Map([['u1', 0.1]]))
    expect(got.unplanned).toEqual([])
  })

  it('計画外行は計画値が入ったらキーを消し、計画のある行へ移る', () => {
    const got = computeMonthlyActualsFromRecords(
      input({
        records: [
          rec({ workDate: '2026-11-05', startMinute: 0, endMinute: 960 }),
        ],
        assignments: [
          row('u1', {
            taskId: T_UNPLANNED,
            actualMonthlyValues: { [MONTH]: 0.1 },
          }),
          row('a1', { monthlyValues: { [MONTH]: 0.3 } }),
        ],
      }),
    )
    expect(got.set).toEqual(new Map([['a1', 0.1]]))
    expect(got.remove).toEqual(new Set(['u1']))
  })

  it('子の無い案件では案件そのものの行が計画外行になる（ARCH §15 #2）', () => {
    const got = computeMonthlyActualsFromRecords(
      input({
        records: [
          rec({
            projectId: P2,
            workDate: '2026-11-05',
            startMinute: 0,
            endMinute: 960,
          }),
        ],
        assignments: [
          row('b1', { projectId: P2, taskId: P2, monthlyValues: {} }),
        ],
      }),
    )
    expect(got.set).toEqual(new Map([['b1', 0.1]]))
    expect(got.unplanned).toEqual([])
  })

  it('時間の無くなった計画外行のキーは消す', () => {
    const got = computeMonthlyActualsFromRecords(
      input({
        records: [
          rec({
            projectId: P2,
            workDate: '2026-11-05',
            startMinute: 0,
            endMinute: 960,
          }),
        ],
        assignments: [
          row('u1', {
            taskId: T_UNPLANNED,
            actualMonthlyValues: { [MONTH]: 0.2 },
          }),
        ],
      }),
    )
    expect(got.remove).toEqual(new Set(['u1']))
  })

  it('他の担当者の行には触らない', () => {
    const got = computeMonthlyActualsFromRecords(
      input({
        records: [
          rec({ workDate: '2026-11-05', startMinute: 0, endMinute: 960 }),
        ],
        assignments: [
          row('a1', { monthlyValues: { [MONTH]: 0.5 } }),
          row('x1', {
            memberId: OTHER_MEMBER,
            monthlyValues: { [MONTH]: 0.5 },
            actualMonthlyValues: { [MONTH]: 0.9 },
          }),
        ],
      }),
    )
    expect(got.set).toEqual(new Map([['a1', 0.1]]))
    expect(got.remove.size).toBe(0)
  })

  it('入力の並び順を変えても同じ結果になる', () => {
    const records = [
      rec({ workDate: '2026-11-05', startMinute: 0, endMinute: 1000 }),
      rec({
        projectId: P2,
        workDate: '2026-11-06',
        startMinute: 0,
        endMinute: 500,
      }),
      rec({ workDate: '2026-11-07', startMinute: 0, endMinute: 45 }),
    ]
    const assignments = [
      row('a1', { taskId: T1, monthlyValues: { [MONTH]: 0.25 } }),
      row('a2', { taskId: T2, monthlyValues: { [MONTH]: 0.25 } }),
      row('a3', { taskId: T2, monthlyValues: { [MONTH]: 0.5 } }),
      row('b1', { projectId: P2, taskId: P2, monthlyValues: {} }),
    ]
    const base = computeMonthlyActualsFromRecords(
      input({ records, assignments }),
    )
    const rev = computeMonthlyActualsFromRecords(
      input({
        records: [...records].reverse(),
        assignments: [...assignments].reverse(),
      }),
    )
    expect(rev.set).toEqual(base.set)
    expect([...rev.set.keys()]).toEqual([...base.set.keys()])
    expect(rev.remove).toEqual(base.remove)
    expect(rev.unplanned).toEqual(base.unplanned)
    // P1: 1045分 → 0.11人月を 1:1:2 で → 0.03,0.03,0.05 の端数調整で合計0.11
    const p1Sum = ['a1', 'a2', 'a3'].reduce(
      (s, id) => s + Math.round((base.set.get(id) ?? 0) * 100),
      0,
    )
    expect(p1Sum).toBe(11)
  })
})

describe('重なりの判定（D20: 1人の時間は重ならない）', () => {
  const ME = 'me'
  const rec = (
    id: string,
    workDate: string,
    startMinute: number,
    endMinute: number,
    memberId = ME,
  ) => ({ id, memberId, workDate, startMinute, endMinute })

  it('絶対軸へ直すと、日付が1日進むごとに1440分進む', () => {
    const a = toAbsoluteRange({
      workDate: '2026-11-10',
      startMinute: 540,
      endMinute: 600,
    })
    const b = toAbsoluteRange({
      workDate: '2026-11-11',
      startMinute: 540,
      endMinute: 600,
    })
    expect(b.start - a.start).toBe(1440)
    expect(a.end - a.start).toBe(60)
  })

  it('時間が重なる枠を検出する', () => {
    expect(
      recordsOverlap(
        rec('a', '2026-11-10', 540, 600),
        rec('b', '2026-11-10', 570, 630),
      ),
    ).toBe(true)
  })

  it('反証: 境界が接するだけ（終了＝次の開始）は重ならない', () => {
    expect(
      recordsOverlap(
        rec('a', '2026-11-10', 540, 600),
        rec('b', '2026-11-10', 600, 660),
      ),
    ).toBe(false)
  })

  it('日をまたぐ枠は、翌日の早朝の枠と重なる（workDate が違っても検出する）', () => {
    // 11/10 22:00〜翌2:00 と 11/11 1:00〜3:00
    expect(
      recordsOverlap(
        rec('a', '2026-11-10', 1320, 1560),
        rec('b', '2026-11-11', 60, 180),
      ),
    ).toBe(true)
    // 11/11 2:00〜 なら接するだけ
    expect(
      recordsOverlap(
        rec('a', '2026-11-10', 1320, 1560),
        rec('b', '2026-11-11', 120, 180),
      ),
    ).toBe(false)
  })

  it('月末をまたいでも検出する（3/31 23:00〜翌1:00 と 4/1 0:30〜）', () => {
    expect(
      recordsOverlap(
        rec('a', '2026-03-31', 1380, 1500),
        rec('b', '2026-04-01', 30, 90),
      ),
    ).toBe(true)
  })

  it('findOverlappingRecord は同じ担当者の重なる枠を返す', () => {
    const records = [
      rec('x', '2026-11-10', 480, 540),
      rec('y', '2026-11-10', 600, 720),
    ]
    expect(
      findOverlappingRecord(
        {
          memberId: ME,
          workDate: '2026-11-10',
          startMinute: 660,
          endMinute: 780,
        },
        records,
      )?.id,
    ).toBe('y')
  })

  it('反証: 他人の枠とは重なってよい（担当者ごとの制約）', () => {
    expect(
      findOverlappingRecord(
        {
          memberId: ME,
          workDate: '2026-11-10',
          startMinute: 540,
          endMinute: 600,
        },
        [rec('o', '2026-11-10', 540, 600, 'someone-else')],
      ),
    ).toBeNull()
  })

  it('反証: 自分自身（同じ id）は重なりに数えない（時刻だけ直す更新を拒否しない）', () => {
    const self = rec('s', '2026-11-10', 540, 600)
    expect(
      findOverlappingRecord({ ...self, endMinute: 660 }, [self]),
    ).toBeNull()
  })

  it('複数重なるときは開始の早い枠を返し、入力順に依らない', () => {
    const records = [
      rec('late', '2026-11-10', 600, 660),
      rec('early', '2026-11-10', 480, 560),
    ]
    const candidate = {
      memberId: ME,
      workDate: '2026-11-10',
      startMinute: 540,
      endMinute: 630,
    }
    expect(findOverlappingRecord(candidate, records)?.id).toBe('early')
    expect(findOverlappingRecord(candidate, [...records].reverse())?.id).toBe(
      'early',
    )
  })
})
