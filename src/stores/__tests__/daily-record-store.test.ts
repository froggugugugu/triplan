import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  DailyRecord,
  DailyRecordWriteResult,
} from '@/shared/types/daily-record'
import { useActualsStore } from '@/stores/actuals-store'
import { useAssignmentStore } from '@/stores/assignment-store'
import {
  resetDailyRecordStoreInternals,
  useDailyRecordStore,
} from '@/stores/daily-record-store'
import { useProjectsStore } from '@/stores/projects-store'

const api = {
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  listManagedMonths: vi.fn(),
  getUnclassifiedSummary: vi.fn(),
}
let hasApi = true

vi.mock('@/infrastructure/adapters', () => ({
  getDataAdapter: () => ({ dailyRecords: hasApi ? api : undefined }),
}))
vi.mock('@/shared/hooks/use-toast', () => ({ toast: vi.fn() }))

const MEMBER = '00000000-0000-4000-8000-0000000000a1'
const PROJECT = '00000000-0000-4000-8000-0000000000b1'
const TASK = '00000000-0000-4000-8000-0000000000b2'
const ROW = '00000000-0000-4000-8000-0000000000c1'

function record(overrides: Partial<DailyRecord> = {}): DailyRecord {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    memberId: MEMBER,
    projectId: PROJECT,
    workDate: '2026-11-10',
    startMinute: 540,
    endMinute: 600,
    canReadNote: true,
    enteredByName: '本人',
    enteredAsProxy: false,
    createdAt: '2026-11-10T00:00:00.000Z',
    updatedAt: '2026-11-10T00:00:00.000Z',
    ...overrides,
  }
}

function writeResult(
  rec: DailyRecord | null,
  extra: Partial<DailyRecordWriteResult> = {},
): DailyRecordWriteResult {
  return {
    record: rec,
    assignments: [],
    removedAssignmentIds: [],
    projects: [],
    managedMonths: [],
    ...extra,
  }
}

const input = (overrides: Record<string, unknown> = {}) => ({
  memberId: MEMBER,
  projectId: PROJECT,
  workDate: '2026-11-10',
  startMinute: 660,
  endMinute: 720,
  ...overrides,
})

async function toastTitles(): Promise<string[]> {
  const { toast } = await import('@/shared/hooks/use-toast')
  return vi.mocked(toast).mock.calls.map((c) => String(c[0]?.title))
}

async function loadWith(records: DailyRecord[]) {
  api.list.mockResolvedValueOnce({
    asOf: '2026-11-15',
    timeZone: 'Asia/Tokyo',
    records,
  })
  await useDailyRecordStore
    .getState()
    .loadRange({ memberId: MEMBER, from: '2026-11-09', to: '2026-11-15' })
}

describe('useDailyRecordStore', () => {
  beforeEach(() => {
    hasApi = true
    vi.clearAllMocks()
    resetDailyRecordStoreInternals()
    useDailyRecordStore.setState({
      records: [],
      range: null,
      asOf: null,
      timeZone: null,
      loading: false,
    })
    useAssignmentStore.setState({ assignments: [] })
    useProjectsStore.setState({ projects: [] })
    useActualsStore.setState({
      monthlyCloseEvents: [],
      dailyManagedMonths: {},
    })
  })

  describe('loadRange', () => {
    it('担当者×期間の枠と、サーバーの基準日・タイムゾーンを持つ', async () => {
      await loadWith([record()])
      const state = useDailyRecordStore.getState()
      expect(api.list).toHaveBeenCalledWith({
        memberId: MEMBER,
        from: '2026-11-09',
        to: '2026-11-15',
      })
      expect(state.records).toHaveLength(1)
      expect(state.asOf).toBe('2026-11-15')
      expect(state.timeZone).toBe('Asia/Tokyo')
      expect(state.loading).toBe(false)
    })

    it('反証: 後から始めた読込が先に終わっても、古い応答で上書きしない', async () => {
      let resolveOld: (value: unknown) => void = () => {}
      api.list.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveOld = resolve
        }),
      )
      const oldLoad = useDailyRecordStore
        .getState()
        .loadRange({ memberId: MEMBER, from: '2026-11-02', to: '2026-11-08' })
      await loadWith([record({ workDate: '2026-11-12' })])
      resolveOld({ asOf: '2026-11-01', timeZone: 'UTC', records: [] })
      await oldLoad
      const state = useDailyRecordStore.getState()
      expect(state.records.map((r) => r.workDate)).toEqual(['2026-11-12'])
      expect(state.range?.from).toBe('2026-11-09')
      expect(state.asOf).toBe('2026-11-15')
    })

    it('local モード（通信口が無い）では何もしない', async () => {
      hasApi = false
      await useDailyRecordStore
        .getState()
        .loadRange({ memberId: MEMBER, from: '2026-11-09', to: '2026-11-15' })
      expect(api.list).not.toHaveBeenCalled()
      expect(
        await useDailyRecordStore.getState().createRecord(input()),
      ).toBeNull()
    })
  })

  describe('createRecord', () => {
    it('すぐに枠を出し、応答の確定行で置き換え、再集計の結果を各ストアへ渡す', async () => {
      const assignment = {
        id: ROW,
        projectId: PROJECT,
        taskId: TASK,
        memberId: MEMBER,
        monthlyValues: {},
        actualMonthlyValues: { '2026-11': 0.05 },
        createdAt: '2026-11-10T00:00:00.000Z',
        updatedAt: '2026-11-10T00:00:00.000Z',
      }
      const task = {
        id: TASK,
        code: 'P001-02',
        name: '計画外作業',
        parentId: PROJECT,
        level: 1,
        status: 'not_started' as const,
        confidence: null,
        completed: false,
        systemKind: 'unplanned_work' as const,
        createdAt: '2026-11-10T00:00:00.000Z',
        updatedAt: '2026-11-10T00:00:00.000Z',
      }
      let resolveCreate: (value: DailyRecordWriteResult) => void = () => {}
      api.create.mockImplementationOnce(
        (_input: unknown, options: { id: string }) =>
          new Promise<DailyRecordWriteResult>((resolve) => {
            resolveCreate = (value) =>
              resolve({
                ...value,
                record: record({
                  id: options.id,
                  startMinute: 660,
                  endMinute: 720,
                  enteredByName: 'サーバーが付けた名前',
                }),
              })
          }),
      )

      const pending = useDailyRecordStore.getState().createRecord(input())
      // 応答の前に、もう枠が見えている（楽観的更新）
      expect(useDailyRecordStore.getState().records).toHaveLength(1)
      const draftId = useDailyRecordStore.getState().records[0]?.id
      await Promise.resolve()
      await Promise.resolve()
      expect(api.create.mock.calls[0]?.[1]).toEqual({ id: draftId })

      resolveCreate(
        writeResult(null, {
          assignments: [assignment],
          projects: [task],
          managedMonths: [
            { memberId: MEMBER, month: '2026-11', managed: true },
          ],
        }),
      )
      const created = await pending

      expect(created?.id).toBe(draftId)
      expect(useDailyRecordStore.getState().records[0]?.enteredByName).toBe(
        'サーバーが付けた名前',
      )
      expect(useAssignmentStore.getState().assignments).toEqual([assignment])
      expect(useProjectsStore.getState().projects.map((p) => p.id)).toEqual([
        TASK,
      ])
      expect(useActualsStore.getState().isDailyManaged(MEMBER, '2026-11')).toBe(
        true,
      )
    })

    it('反証: 失敗したら枠だけを消し、アサインには触れない', async () => {
      useAssignmentStore.setState({
        assignments: [
          {
            id: ROW,
            projectId: PROJECT,
            taskId: TASK,
            memberId: MEMBER,
            monthlyValues: { '2026-11': 0.5 },
            actualMonthlyValues: { '2026-11': 0.4 },
            createdAt: '2026-11-01T00:00:00.000Z',
            updatedAt: '2026-11-01T00:00:00.000Z',
          },
        ],
      })
      const before = useAssignmentStore.getState().assignments
      api.create.mockRejectedValueOnce(new Error('サーバーエラー'))

      const created = await useDailyRecordStore.getState().createRecord(input())

      expect(created).toBeNull()
      expect(useDailyRecordStore.getState().records).toEqual([])
      expect(useAssignmentStore.getState().assignments).toBe(before)
      expect(await toastTitles()).toEqual(['作業記録の作成に失敗しました'])
    })

    it('反証: 他の枠と重なる時間は、通信せずに止めて理由を伝える（接するだけは通す）', async () => {
      await loadWith([record()]) // 9:00-10:00
      const overlapping = await useDailyRecordStore
        .getState()
        .createRecord(input({ startMinute: 570, endMinute: 630 }))
      expect(overlapping).toBeNull()
      expect(api.create).not.toHaveBeenCalled()
      expect(useDailyRecordStore.getState().records).toHaveLength(1)
      expect(await toastTitles()).toEqual([
        '他の作業記録と時間が重なっています',
      ])

      api.create.mockImplementationOnce(
        async (_input: unknown, options: { id: string }) =>
          writeResult(
            record({ id: options.id, startMinute: 600, endMinute: 660 }),
          ),
      )
      const touching = await useDailyRecordStore
        .getState()
        .createRecord(input({ startMinute: 600, endMinute: 660 }))
      expect(touching).not.toBeNull()
    })

    it('反証: 締め済み月にかかる枠（月をまたいで片側だけでも）は、通信せずに止める', async () => {
      useActualsStore.setState({
        monthlyCloseEvents: [
          {
            id: '00000000-0000-4000-8000-0000000000e1',
            month: '2026-10',
            action: 'close',
            reason: null,
            occurredAt: '2026-11-01T00:00:00.000Z',
            actorName: null,
          },
        ],
      })
      // 10/31 23:00 〜 11/1 01:00
      const created = await useDailyRecordStore.getState().createRecord(
        input({
          workDate: '2026-10-31',
          startMinute: 1380,
          endMinute: 1500,
        }),
      )
      expect(created).toBeNull()
      expect(api.create).not.toHaveBeenCalled()
      expect(await toastTitles()).toEqual([
        '2026-10は締め済みのため変更できません',
      ])
    })
  })

  describe('updateRecord', () => {
    it('楽観的に反映し、楽観ロックの期待値に確定済みの更新時刻を送る', async () => {
      await loadWith([record()])
      const id = record().id
      api.update.mockResolvedValueOnce(
        writeResult(
          record({ endMinute: 660, updatedAt: '2026-11-10T01:00:00.000Z' }),
        ),
      )
      const pending = useDailyRecordStore
        .getState()
        .updateRecord(id, { endMinute: 660 })
      expect(useDailyRecordStore.getState().records[0]?.endMinute).toBe(660)
      await pending
      expect(api.update).toHaveBeenCalledWith(
        id,
        { endMinute: 660 },
        { expectedUpdatedAt: '2026-11-10T00:00:00.000Z' },
      )
      expect(useDailyRecordStore.getState().records[0]?.updatedAt).toBe(
        '2026-11-10T01:00:00.000Z',
      )
    })

    it('反証: 応答を待たずに続けて2回変えても、2回目は1回目の確定後の更新時刻を期待値にする（412にならない）', async () => {
      await loadWith([record()])
      const id = record().id
      let resolveFirst: (value: DailyRecordWriteResult) => void = () => {}
      api.update
        .mockReturnValueOnce(
          new Promise<DailyRecordWriteResult>((resolve) => {
            resolveFirst = resolve
          }),
        )
        .mockResolvedValueOnce(
          writeResult(
            record({ endMinute: 720, updatedAt: '2026-11-10T02:00:00.000Z' }),
          ),
        )

      const first = useDailyRecordStore
        .getState()
        .updateRecord(id, { endMinute: 660 })
      const second = useDailyRecordStore
        .getState()
        .updateRecord(id, { endMinute: 720 })
      // 2回目は、1回目の応答が返るまで送らない
      await Promise.resolve()
      expect(api.update).toHaveBeenCalledTimes(1)
      // 表示は最後の操作（720）のまま
      expect(useDailyRecordStore.getState().records[0]?.endMinute).toBe(720)

      resolveFirst(
        writeResult(
          record({ endMinute: 660, updatedAt: '2026-11-10T01:00:00.000Z' }),
        ),
      )
      await first
      // 1回目の確定で、表示が古い値（660）へ巻き戻らない
      expect(useDailyRecordStore.getState().records[0]?.endMinute).toBe(720)
      await second

      expect(api.update.mock.calls[1]?.[2]).toEqual({
        expectedUpdatedAt: '2026-11-10T01:00:00.000Z',
      })
      expect(useDailyRecordStore.getState().records[0]).toMatchObject({
        endMinute: 720,
        updatedAt: '2026-11-10T02:00:00.000Z',
      })
    })

    it('反証: 失敗したら、サーバーが確定した最後の状態へ枠だけを戻す', async () => {
      await loadWith([record()])
      api.update.mockRejectedValueOnce(
        Object.assign(new Error('他のユーザーが先に更新しました'), {
          status: 412,
        }),
      )
      const result = await useDailyRecordStore
        .getState()
        .updateRecord(record().id, { endMinute: 660 })
      expect(result).toBeNull()
      expect(useDailyRecordStore.getState().records[0]?.endMinute).toBe(600)
      expect((await toastTitles()).length).toBe(1)
    })

    it('反証: 隣の枠へ食い込む変更・締め済み月へ動かす変更は、通信せずに止める', async () => {
      await loadWith([
        record(),
        record({
          id: '00000000-0000-4000-8000-000000000002',
          startMinute: 600,
          endMinute: 660,
        }),
      ])
      expect(
        await useDailyRecordStore
          .getState()
          .updateRecord(record().id, { endMinute: 615 }),
      ).toBeNull()
      // 自分自身の範囲内の伸縮は重なりではない
      api.update.mockResolvedValueOnce(
        writeResult(record({ startMinute: 510 })),
      )
      expect(
        await useDailyRecordStore
          .getState()
          .updateRecord(record().id, { startMinute: 510 }),
      ).not.toBeNull()

      useActualsStore.setState({
        monthlyCloseEvents: [
          {
            id: '00000000-0000-4000-8000-0000000000e1',
            month: '2026-10',
            action: 'close',
            reason: null,
            occurredAt: '2026-11-01T00:00:00.000Z',
            actorName: null,
          },
        ],
      })
      expect(
        await useDailyRecordStore
          .getState()
          .updateRecord(record().id, { workDate: '2026-10-20' }),
      ).toBeNull()
      expect(api.update).toHaveBeenCalledTimes(1)
    })

    it('メモを空にすると表示からも消え、送る内容は空文字のまま（サーバーが「メモなし」にする）', async () => {
      await loadWith([record({ note: '前のメモ' })])
      api.update.mockResolvedValueOnce(writeResult(record()))
      await useDailyRecordStore
        .getState()
        .updateRecord(record().id, { note: '' })
      expect(api.update.mock.calls[0]?.[1]).toEqual({ note: '' })
      expect(
        Object.hasOwn(useDailyRecordStore.getState().records[0] ?? {}, 'note'),
      ).toBe(false)
    })
  })

  describe('deleteRecord', () => {
    it('すぐに消し、応答の再集計の結果（消えたアサイン行）を反映する', async () => {
      await loadWith([record()])
      useAssignmentStore.setState({
        assignments: [
          {
            id: ROW,
            projectId: PROJECT,
            taskId: TASK,
            memberId: MEMBER,
            monthlyValues: {},
            actualMonthlyValues: { '2026-11': 0.05 },
            createdAt: '2026-11-01T00:00:00.000Z',
            updatedAt: '2026-11-01T00:00:00.000Z',
          },
        ],
      })
      useActualsStore.setState({
        dailyManagedMonths: { [`${MEMBER}:2026-11`]: true },
      })
      api.remove.mockResolvedValueOnce(
        writeResult(null, {
          removedAssignmentIds: [ROW],
          managedMonths: [
            { memberId: MEMBER, month: '2026-11', managed: false },
          ],
        }),
      )
      expect(
        await useDailyRecordStore.getState().deleteRecord(record().id),
      ).toBe(true)
      expect(useDailyRecordStore.getState().records).toEqual([])
      expect(useAssignmentStore.getState().assignments).toEqual([])
      expect(useActualsStore.getState().isDailyManaged(MEMBER, '2026-11')).toBe(
        false,
      )
    })

    it('反証: 失敗したら枠を戻す。締め済み月の枠は消せない', async () => {
      await loadWith([record()])
      api.remove.mockRejectedValueOnce(new Error('サーバーエラー'))
      expect(
        await useDailyRecordStore.getState().deleteRecord(record().id),
      ).toBe(false)
      expect(useDailyRecordStore.getState().records).toHaveLength(1)

      useActualsStore.setState({
        monthlyCloseEvents: [
          {
            id: '00000000-0000-4000-8000-0000000000e1',
            month: '2026-11',
            action: 'close',
            reason: null,
            occurredAt: '2026-12-01T00:00:00.000Z',
            actorName: null,
          },
        ],
      })
      expect(
        await useDailyRecordStore.getState().deleteRecord(record().id),
      ).toBe(false)
      expect(api.remove).toHaveBeenCalledTimes(1)
    })
  })
})
