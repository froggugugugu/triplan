/**
 * 日次の作業記録の集計と月次実績への反映（純関数）。
 *
 * クライアント（表示・ガード）とサーバー（再集計 `server/src/daily-records/reconcile.ts`）で
 * 同じ判定を使うため shared に置く。設計: output/design/ARCH_daily-time-records.md §5.4.1。
 *
 * - 同じ担当者の枠は重ならない（D20）。判定は絶対軸の半開区間で行う
 * - 枠は 0 時で分割し、計上日ごとに予定／実績を判定する（D3・D15）
 * - 実績になるのは案件枠（projectId あり）の計上日 < asOf の部分だけ（D8・D10）
 * - 人月への換算は担当者×月×案件の合計で1回だけ丸める（NFR-001）
 * - 按分は 0.01 人月単位の最大剰余法。同点は id 昇順。比較はすべて整数で行う
 */

import type { AssignmentEntry } from '@/shared/types/assignment'
import { MINUTES_PER_DAY } from '@/shared/types/daily-record'
import type { Project } from '@/shared/types/project'

/** 分割と月の判定に要る枠の最小形 */
export type RecordSpan = {
  workDate: string
  startMinute: number
  endMinute: number
}

/** 集計に要る枠の最小形（応答・エクスポートのどちらの形でも渡せる） */
export type RecordForSum = RecordSpan & {
  memberId: string
  projectId: string | null
}

export type DayPiece = { date: string; minutes: number }

export type ManMonthSettings = {
  hoursPerDay: number
  workdaysPerMonth: number
}

/** "YYYY-MM-DD" に日数を足す（暦の計算は UTC で行い、タイムゾーンの影響を受けない） */
function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** 絶対軸（1970-01-01 の 0 時からの分）での半開区間 [start, end) */
export type AbsoluteRange = { start: number; end: number }

/**
 * 枠を絶対軸の区間へ直す。`workDate` の違う枠同士（日をまたぐ枠と翌日の枠など）を
 * 同じ物差しで比べるために使う。暦の計算は UTC で行い、タイムゾーンの影響を受けない
 */
export function toAbsoluteRange(span: RecordSpan): AbsoluteRange {
  const dayIndex = Math.round(
    Date.parse(`${span.workDate}T00:00:00Z`) / 86_400_000,
  )
  const base = dayIndex * MINUTES_PER_DAY
  return { start: base + span.startMinute, end: base + span.endMinute }
}

/** 2つの枠の時間が重なるか。境界が接するだけ（終了＝次の開始）は重ならない */
export function recordsOverlap(a: RecordSpan, b: RecordSpan): boolean {
  const ra = toAbsoluteRange(a)
  const rb = toAbsoluteRange(b)
  return ra.start < rb.end && rb.start < ra.end
}

/**
 * 同じ担当者の枠のうち、候補と時間が重なるものを返す（無ければ null）。
 *
 * 1人の実行時間は同時に2つへ使えないため、枠の重なりは認めない（D20。予定・実績・
 * 未分類の別を問わない）。UI・ストア・サーバーが同じ判定を使う。
 * 候補自身（同じ id）は除く。複数重なるときは開始の早い枠（同時なら id 昇順）を返す
 */
export function findOverlappingRecord<
  R extends RecordSpan & { id: string; memberId: string },
>(
  candidate: RecordSpan & { id?: string; memberId: string },
  records: readonly R[],
): R | null {
  let found: R | null = null
  let foundStart = Number.POSITIVE_INFINITY
  for (const record of records) {
    if (record.memberId !== candidate.memberId) continue
    if (candidate.id !== undefined && record.id === candidate.id) continue
    if (!recordsOverlap(candidate, record)) continue
    const start = toAbsoluteRange(record).start
    if (
      start < foundStart ||
      (start === foundStart && found !== null && record.id < found.id)
    ) {
      found = record
      foundStart = start
    }
  }
  return found
}

/** 枠を 0 時で分割する。24:00 ちょうどで終わる枠は翌日に 0 分を作らない */
export function splitRecordByDay(record: RecordSpan): DayPiece[] {
  const { workDate, startMinute, endMinute } = record
  if (endMinute <= startMinute) return []
  const pieces: DayPiece[] = []
  const firstDay = Math.floor(startMinute / MINUTES_PER_DAY)
  const lastDay = Math.ceil(endMinute / MINUTES_PER_DAY) - 1
  for (let day = firstDay; day <= lastDay; day++) {
    const from = Math.max(startMinute, day * MINUTES_PER_DAY)
    const to = Math.min(endMinute, (day + 1) * MINUTES_PER_DAY)
    if (to > from) {
      pieces.push({ date: addDays(workDate, day), minutes: to - from })
    }
  }
  return pieces
}

/** 枠がかかる暦月（"YYYY-MM"）。締めガードと再集計の影響範囲に使う */
export function getRecordMonths(record: RecordSpan): Set<string> {
  return new Set(splitRecordByDay(record).map((p) => p.date.slice(0, 7)))
}

/** 計上日が実績か（計上日の翌日 0 時に実績になる。D15） */
export function isActualDate(date: string, asOf: string): boolean {
  return date < asOf
}

/** 担当者×月の実績分（案件枠のみ・計上日 < asOf）を案件ごとに合計する */
export function sumActualMinutesByProject(
  records: readonly RecordForSum[],
  memberId: string,
  month: string,
  asOf: string,
): Map<string, number> {
  const result = new Map<string, number>()
  for (const r of records) {
    if (r.memberId !== memberId || r.projectId === null) continue
    for (const piece of splitRecordByDay(r)) {
      if (!piece.date.startsWith(`${month}-`)) continue
      if (!isActualDate(piece.date, asOf)) continue
      result.set(r.projectId, (result.get(r.projectId) ?? 0) + piece.minutes)
    }
  }
  return result
}

/**
 * 日次管理の担当者×月か（案件枠の実績が1件以上。D18）。
 * 換算で 0.00 人月になる短い枠でも日次管理になる
 */
export function isDailyManagedMonth(
  minutesByProject: ReadonlyMap<string, number>,
): boolean {
  for (const minutes of minutesByProject.values()) {
    if (minutes > 0) return true
  }
  return false
}

/**
 * 分を人月へ換算し 0.01 刻みへ丸める。式は `convertToManMonths(minutes / 60, 'hour', …)` と同じだが、
 * 除算を1回にまとめて 0.005 境界で浮動小数点の誤差が丸めを反転させないようにしている
 */
export function toManMonthsFromMinutes(
  minutes: number,
  settings: ManMonthSettings,
): number {
  const minutesPerManMonth =
    60 * settings.hoursPerDay * settings.workdaysPerMonth
  return Math.round((minutes * 100) / minutesPerManMonth) / 100
}

/** 0.01 人月を1単位とした整数 */
function toUnits(manMonths: number): number {
  return Math.round(manMonths * 100)
}

/**
 * 案件の換算値を計画値の比で按分する（0.01 単位の最大剰余法）。
 * 計画値を ×100 した整数を重みにし、端数の比較も整数で行う。端数が同点なら id の昇順。
 * 重みの合計が 0 のときは全行 0（計画外として扱うのは呼び出し側の責務）
 */
export function apportionByPlan(
  total: number,
  rows: ReadonlyArray<{ id: string; plan: number }>,
): Map<string, number> {
  const sorted = [...rows].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  )
  const totalUnits = toUnits(total)
  const weights = sorted.map((r) => Math.max(0, toUnits(r.plan)))
  const weightSum = weights.reduce((s, w) => s + w, 0)
  const result = new Map<string, number>()
  if (weightSum === 0 || totalUnits === 0) {
    for (const r of sorted) result.set(r.id, 0)
    return result
  }
  const shares = sorted.map((r, i) => {
    const numerator = totalUnits * (weights[i] ?? 0)
    return {
      id: r.id,
      units: Math.floor(numerator / weightSum),
      remainder: numerator % weightSum,
      order: i,
    }
  })
  let leftover = totalUnits - shares.reduce((s, x) => s + x.units, 0)
  const byRemainder = [...shares].sort(
    (a, b) => b.remainder - a.remainder || a.order - b.order,
  )
  for (const share of byRemainder) {
    if (leftover <= 0) break
    share.units += 1
    leftover -= 1
  }
  for (const share of shares) result.set(share.id, share.units / 100)
  return result
}

/** 計画外行の判定に要るノードの最小形 */
export type TaskNode = Pick<Project, 'id' | 'parentId'> & {
  systemKind?: Project['systemKind']
}

export type MonthlyActualsInput = {
  memberId: string
  month: string
  asOf: string
  settings: ManMonthSettings
  records: readonly RecordForSum[]
  /** 担当者以外の行が混ざっていてもよい（担当者の行だけを対象にする） */
  assignments: readonly AssignmentEntry[]
  /** 案件・タスクのノード（計画外作業タスクと、子の無い案件の判定に使う） */
  tasks: readonly TaskNode[]
}

export type MonthlyActualsPlan = {
  /** 書く値が今の値と違う行だけ（id 昇順） */
  set: Map<string, number>
  /** 当該月のキーを持っていて、消すべき行 */
  remove: Set<string>
  /** 計画も計画外行も無い案件に時間がある（行の作成はサーバー。ARCH §5.6） */
  unplanned: Array<{ projectId: string; value: number }>
}

/**
 * 日次管理の担当者×月で、担当者の全アサイン行に書く実績を決める（ARCH §5.4.1 の表）。
 * - 計画値 > 0 の行: 案件の換算値を計画値の比で按分（時間が無ければ 0）
 * - 計画外行（計画外作業タスク、または子の無い案件そのもの）で計画値 0: 案件の計画値合計が 0 で
 *   換算値 > 0 なら換算値、そうでなければキーを消す
 * - 計画が無く計画外行も無い案件の換算値 > 0: `unplanned` に積む
 * - それ以外の行: キーを消す（日次管理の月は日次が全キーを所有する）
 *
 * 呼び出し側は事前に `isDailyManagedMonth` で日次管理であることを確かめる
 */
export function computeMonthlyActualsFromRecords(
  input: MonthlyActualsInput,
): MonthlyActualsPlan {
  const { memberId, month, asOf, settings } = input
  const minutes = sumActualMinutesByProject(
    input.records,
    memberId,
    month,
    asOf,
  )
  const totals = new Map<string, number>()
  for (const [projectId, m] of minutes) {
    totals.set(projectId, toManMonthsFromMinutes(m, settings))
  }

  const parentIds = new Set(
    input.tasks.map((t) => t.parentId).filter((id): id is string => !!id),
  )
  const unplannedTaskIds = new Set(
    input.tasks
      .filter((t) => t.systemKind === 'unplanned_work')
      .map((t) => t.id),
  )
  const isUnplannedRow = (row: AssignmentEntry): boolean =>
    unplannedTaskIds.has(row.taskId) ||
    (row.taskId === row.projectId && !parentIds.has(row.projectId))

  const rows = input.assignments
    .filter((a) => a.memberId === memberId)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const planUnits = (row: AssignmentEntry) =>
    Math.max(0, toUnits(row.monthlyValues[month] ?? 0))

  const rowsByProject = new Map<string, AssignmentEntry[]>()
  for (const row of rows) {
    const list = rowsByProject.get(row.projectId) ?? []
    list.push(row)
    rowsByProject.set(row.projectId, list)
  }

  const desired = new Map<string, number>()
  const unplanned: MonthlyActualsPlan['unplanned'] = []
  const projectIds = new Set([...rowsByProject.keys(), ...totals.keys()])
  for (const projectId of [...projectIds].sort()) {
    const projectRows = rowsByProject.get(projectId) ?? []
    const total = totals.get(projectId) ?? 0
    const planned = projectRows.filter((r) => planUnits(r) > 0)
    if (planned.length > 0) {
      const shares = apportionByPlan(
        total,
        planned.map((r) => ({ id: r.id, plan: r.monthlyValues[month] ?? 0 })),
      )
      for (const [id, value] of shares) desired.set(id, value)
      continue
    }
    if (total <= 0) continue
    const unplannedRow = projectRows.find(isUnplannedRow)
    if (unplannedRow) {
      desired.set(unplannedRow.id, total)
    } else {
      unplanned.push({ projectId, value: total })
    }
  }

  const set = new Map<string, number>()
  const remove = new Set<string>()
  for (const row of rows) {
    const current = row.actualMonthlyValues?.[month]
    const value = desired.get(row.id)
    if (value === undefined) {
      if (current !== undefined) remove.add(row.id)
    } else if (current === undefined || toUnits(current) !== toUnits(value)) {
      set.set(row.id, value)
    }
  }
  return { set, remove, unplanned }
}

/** 業務タイムゾーンでの日付（"YYYY-MM-DD"） */
export function getBusinessDate(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}
