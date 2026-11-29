import { describe, expect, it } from 'vitest'
import { convertToManMonths } from '../man-month-utils'

describe('convertToManMonths（工数値→人月、0.01刻み）', () => {
  it('人月はそのまま（丸めのみ）', () => {
    expect(convertToManMonths(0.5, 'manMonth', 20, 8)).toBe(0.5)
    expect(convertToManMonths(0.123, 'manMonth', 20, 8)).toBe(0.12)
  })

  it('人日は月の稼働日数で割る', () => {
    expect(convertToManMonths(10, 'manDay', 20, 8)).toBe(0.5)
  })

  it('時間は1日の時間と月の稼働日数で割る', () => {
    expect(convertToManMonths(160, 'hour', 20, 8)).toBe(1)
    expect(convertToManMonths(80, 'hour', 20, 8)).toBe(0.5)
  })

  it('境界値: 月150時間は0.9375人月→0.94に丸まる', () => {
    expect(convertToManMonths(150, 'hour', 20, 8)).toBe(0.94)
  })

  it('境界値: 15分（0.25時間）は0.00人月に丸まる', () => {
    expect(convertToManMonths(0.25, 'hour', 20, 8)).toBe(0)
  })

  it('1人月を超える値も上限なく換算する', () => {
    expect(convertToManMonths(200, 'hour', 20, 8)).toBe(1.25)
  })
})
