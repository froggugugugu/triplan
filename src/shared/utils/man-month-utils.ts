/**
 * 工数の単位と人月換算。
 *
 * CSV取込（features/actuals）と日次の作業記録の月次反映（サーバー再集計）で同じ式を使うため
 * shared に置く（features→shared の一方向。サーバーからも再利用される）。
 */

export type EffortUnit = 'manMonth' | 'manDay' | 'hour'

/**
 * 工数値を人月へ換算する（0.01刻みへ丸め）。
 * 人日→人月は`workdaysPerMonth`、時間→人日は`hoursPerDay`（いずれも全社設定値）。
 */
export function convertToManMonths(
  value: number,
  unit: EffortUnit,
  workdaysPerMonth: number,
  hoursPerDay: number,
): number {
  let manMonths = value
  if (unit === 'manDay') {
    manMonths = value / workdaysPerMonth
  } else if (unit === 'hour') {
    manMonths = value / hoursPerDay / workdaysPerMonth
  }
  return Math.round(manMonths * 100) / 100
}
