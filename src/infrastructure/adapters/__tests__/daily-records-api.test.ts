import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DataAdapter } from '../data-adapter'
import { LocalJsonAdapter } from '../local-json-adapter'
import { ApiError, PostgresApiAdapter } from '../postgres-api-adapter'

const MEMBER = '00000000-0000-4000-8000-0000000000a1'
const RECORD = '00000000-0000-4000-8000-000000000001'

function setup(respond: () => Response = () => Response.json({})) {
  const fetchMock = vi.fn(async (_url: string | URL, _init?: RequestInit) =>
    respond(),
  )
  vi.stubGlobal('fetch', fetchMock)
  const adapter = new PostgresApiAdapter({
    baseUrl: 'http://localhost:3001',
    getAccessToken: () => 'token',
    onUnauthorized: async () => false,
  })
  const lastCall = () => {
    const [url, init] = fetchMock.mock.calls.at(-1) ?? []
    return {
      url: new URL(String(url)),
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body ? JSON.parse(init.body as string) : undefined,
    }
  }
  return { api: adapter.dailyRecords, lastCall }
}

describe('日次の作業記録の通信口（PostgresApiAdapter.dailyRecords）', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('一覧は担当者と期間をクエリにして取る', async () => {
    const { api, lastCall } = setup()
    await api.list({ memberId: MEMBER, from: '2026-11-09', to: '2026-11-15' })
    const call = lastCall()
    expect(call.method).toBe('GET')
    expect(call.url.pathname).toBe('/api/dailyRecords')
    expect(Object.fromEntries(call.url.searchParams)).toEqual({
      memberId: MEMBER,
      from: '2026-11-09',
      to: '2026-11-15',
    })
    expect(call.headers.Authorization).toBe('Bearer token')
  })

  it('作成はクライアントが決めたidを本文に入れる（指定が無ければ入れない）', async () => {
    const { api, lastCall } = setup()
    const input = {
      memberId: MEMBER,
      projectId: null,
      workDate: '2026-11-10',
      startMinute: 540,
      endMinute: 600,
    }
    await api.create(input, { id: RECORD })
    expect(lastCall()).toMatchObject({
      method: 'POST',
      body: { ...input, id: RECORD },
    })
    await api.create(input)
    expect(Object.hasOwn(lastCall().body, 'id')).toBe(false)
  })

  it('変更は期待する更新時刻をヘッダーで送る（指定が無ければ送らない）', async () => {
    const { api, lastCall } = setup()
    await api.update(
      RECORD,
      { endMinute: 660 },
      { expectedUpdatedAt: '2026-11-10T00:00:00.000Z' },
    )
    const call = lastCall()
    expect(call.method).toBe('PATCH')
    expect(call.url.pathname).toBe(`/api/dailyRecords/${RECORD}`)
    expect(call.body).toEqual({ endMinute: 660 })
    expect(call.headers['X-Expected-Updated-At']).toBe(
      '2026-11-10T00:00:00.000Z',
    )
    await api.update(RECORD, { endMinute: 660 })
    expect(Object.hasOwn(lastCall().headers, 'X-Expected-Updated-At')).toBe(
      false,
    )
  })

  it('削除は再集計の結果を返す（204 ではなく本文つき）', async () => {
    const result = {
      record: null,
      assignments: [],
      removedAssignmentIds: ['x'],
      projects: [],
      managedMonths: [],
    }
    const { api, lastCall } = setup(() => Response.json(result))
    expect(await api.remove(RECORD)).toEqual(result)
    expect(lastCall().method).toBe('DELETE')
  })

  it('日次管理の月・未分類の集計は専用のパスで取る', async () => {
    const { api, lastCall } = setup(() => Response.json([]))
    await api.listManagedMonths({ from: '2026-04', to: '2027-03' })
    expect(lastCall().url.pathname).toBe('/api/dailyRecords/managed-months')
    expect(Object.fromEntries(lastCall().url.searchParams)).toEqual({
      from: '2026-04',
      to: '2027-03',
    })
    await api.getUnclassifiedSummary('2026-11')
    expect(lastCall().url.pathname).toBe(
      '/api/dailyRecords/unclassified-summary',
    )
    expect(lastCall().url.searchParams.get('month')).toBe('2026-11')
  })

  it.each([
    [400, '2026-10は締め済みのため変更できません'],
    [403, '他の担当者の作業記録は変更できません'],
    [409, '他の作業記録と時間が重なっています'],
    [412, '他のユーザーが先に更新しました。最新の内容を読み込み直してください'],
  ])(
    '反証: %i はステータスと文言を持つエラーとして投げる',
    async (status, message) => {
      const { api } = setup(() => Response.json({ error: message }, { status }))
      const error = await api
        .update(RECORD, { endMinute: 660 })
        .catch((e: unknown) => e)
      expect(error).toBeInstanceOf(ApiError)
      expect(error).toMatchObject({ status, message })
    },
  )

  it('反証: local モードのアダプタは通信口を持たない', () => {
    const local: DataAdapter = new LocalJsonAdapter()
    expect(local.dailyRecords).toBeUndefined()
  })
})
