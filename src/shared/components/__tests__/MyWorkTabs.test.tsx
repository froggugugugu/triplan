import { describe, expect, it } from 'vitest'
import { isMyWorkPath } from '../MyWorkTabs'

describe('isMyWorkPath', () => {
  it('アサイン・担当タスク・作業記録をマイワーク配下とみなす', () => {
    for (const path of ['/my-work', '/my-tasks', '/daily-records']) {
      expect(isMyWorkPath(path)).toBe(true)
    }
  })

  it('反証: 案件単位の画面や前方一致するだけのパスは含めない', () => {
    for (const path of [
      '/assignment',
      '/my-work-old',
      '/',
      '/monthly-actuals',
    ]) {
      expect(isMyWorkPath(path)).toBe(false)
    }
  })
})
