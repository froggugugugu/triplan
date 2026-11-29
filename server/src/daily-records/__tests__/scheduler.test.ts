import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// 追いつきの本体はDBを使う。ここでは「いつDBへ行くか」だけを確かめるため接続を作らない
vi.mock('../../db/client.js', () => ({ db: {} }))

const { clock } = await import('../clock.js')
const {
  ensureReconciledForRead,
  ensureReconciledUpTo,
  resetReconcileCache,
  startDailyRecordScheduler,
} = await import('../scheduler.js')

const at = (iso: string) => () => new Date(iso)
const originalNow = clock.now

describe('ensureReconciledUpTo（読込時の追いつき）', () => {
  beforeEach(() => {
    resetReconcileCache()
    clock.now = at('2026-06-15T03:00:00.000Z')
  })
  afterEach(() => {
    clock.now = originalNow
    vi.useRealTimers()
  })

  it('業務タイムゾーンの今日を基準日として渡す', async () => {
    const run = vi.fn().mockResolvedValue(0)
    // UTC では 6/15 の 15:30 だが、東京では 6/16 の 0:30
    clock.now = at('2026-06-15T15:30:00.000Z')
    await ensureReconciledUpTo(run)
    expect(run).toHaveBeenCalledWith('2026-06-16')
  })

  it('今日の分を確かめた後は、同じ日のうちは追いつきを呼ばない（DBに触れない）', async () => {
    const run = vi.fn().mockResolvedValue(0)
    await ensureReconciledUpTo(run)
    await ensureReconciledUpTo(run)
    await ensureReconciledUpTo(run)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('日付が変わると、もう一度追いつく', async () => {
    const run = vi.fn().mockResolvedValue(0)
    await ensureReconciledUpTo(run)
    clock.now = at('2026-06-16T03:00:00.000Z')
    await ensureReconciledUpTo(run)
    expect(run.mock.calls.map((c) => c[0])).toEqual([
      '2026-06-15',
      '2026-06-16',
    ])
  })

  it('同時に呼ばれても追いつきは1回で、全員がその完了を待つ', async () => {
    let finish: () => void = () => {}
    const run = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    let done = 0
    const calls = [1, 2, 3].map(() =>
      ensureReconciledUpTo(run).then(() => {
        done += 1
      }),
    )
    await Promise.resolve()
    expect(run).toHaveBeenCalledTimes(1)
    expect(done).toBe(0)
    finish()
    await Promise.all(calls)
    expect(done).toBe(3)
  })

  it('反証: 追いつきが失敗したら確かめたことにしない（次の呼び出しでやり直す）', async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValue(0)
    await expect(ensureReconciledUpTo(run)).rejects.toThrow('db down')
    await ensureReconciledUpTo(run)
    expect(run).toHaveBeenCalledTimes(2)
  })
})

describe('startDailyRecordScheduler', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    clock.now = originalNow
    resetReconcileCache()
  })

  it('アプリの組み立て（app.ts）からは起動しない。起動するのは実プロセスの入口だけ', async () => {
    const { readFileSync } = await import('node:fs')
    const read = (name: string) =>
      readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8')
    expect(read('app.ts')).not.toContain('startDailyRecordScheduler')
    expect(read('index.ts')).toContain('startDailyRecordScheduler(')
  })

  it('失敗してもプロセスを落とさず、ログへ残して次の周期を待つ。止める関数で止まる', async () => {
    vi.useFakeTimers()
    // 接続を持たないモックのDBなので、追いつきは必ず失敗する
    const log = { error: vi.fn() }
    const stop = startDailyRecordScheduler(log, 1000)
    await vi.advanceTimersByTimeAsync(0)
    expect(log.error).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2000)
    expect(log.error).toHaveBeenCalledTimes(3)
    stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(log.error).toHaveBeenCalledTimes(3)
  })
})

describe('ensureReconciledForRead（読込の前の追いつき。失敗しても読込を止めない）', () => {
  beforeEach(() => {
    resetReconcileCache()
    clock.now = at('2026-06-15T03:00:00.000Z')
  })
  afterEach(() => {
    clock.now = originalNow
    vi.useRealTimers()
  })

  it('成功すれば、同じ日のうちは追いつきを呼ばない', async () => {
    const run = vi.fn().mockResolvedValue(0)
    await ensureReconciledForRead(undefined, run)
    await ensureReconciledForRead(undefined, run)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('反証: 失敗しても例外を投げず、エラーの文面（SQLの引数を含みうる）をログへ渡さない', async () => {
    const log = { error: vi.fn() }
    const run = vi
      .fn()
      .mockRejectedValue(new Error('Failed query: update … params: 秘密のメモ'))
    await expect(ensureReconciledForRead(log, run)).resolves.toBeUndefined()
    expect(log.error).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(log.error.mock.calls)).not.toContain('秘密のメモ')
  })

  it('反証: 失敗が続く間、リクエストのたびにやり直さない（間隔を空けて再試行する）', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-06-15T03:00:00.000Z'))
    const run = vi.fn().mockRejectedValue(new Error('db down'))
    await ensureReconciledForRead(undefined, run)
    await ensureReconciledForRead(undefined, run)
    await ensureReconciledForRead(undefined, run)
    expect(run).toHaveBeenCalledTimes(1)

    vi.setSystemTime(new Date('2026-06-15T03:01:01.000Z'))
    run.mockResolvedValue(0)
    await ensureReconciledForRead(undefined, run)
    expect(run).toHaveBeenCalledTimes(2)
  })
})

describe('ensureReconciledUpTo: 待っている間に日付が変わったら、今日の分までやり直す', () => {
  beforeEach(() => {
    resetReconcileCache()
  })
  afterEach(() => {
    clock.now = originalNow
  })

  it('前日分の追いつきを待った呼び出しも、戻るときには今日の分が済んでいる', async () => {
    clock.now = at('2026-06-15T14:59:00.000Z') // 東京 6/15 23:59
    let finishFirst: () => void = () => {}
    const run = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishFirst = resolve
          }),
      )
      .mockResolvedValue(undefined)
    const first = ensureReconciledUpTo(run)
    clock.now = at('2026-06-15T15:01:00.000Z') // 東京 6/16 0:01
    const second = ensureReconciledUpTo(run)
    finishFirst()
    await Promise.all([first, second])
    expect(run.mock.calls.map((c) => c[0])).toEqual([
      '2026-06-15',
      '2026-06-16',
    ])
  })
})
