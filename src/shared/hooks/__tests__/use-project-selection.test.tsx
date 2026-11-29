import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { useAppStore } from '@/stores'
import { useProjectSelection } from '../use-project-selection'

const A = { id: '00000000-0000-4000-8000-00000000000a' }
const B = { id: '00000000-0000-4000-8000-00000000000b' }

function wrapperAt(entry: string | { pathname: string; state: unknown }) {
  return ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[entry]}>{children}</MemoryRouter>
  )
}

function useSelectionWithLocation(candidates: { id: string }[]) {
  const [selected, select] = useProjectSelection(candidates)
  const location = useLocation()
  const navigate = useNavigate()
  return { selected, select, navigate, search: location.search }
}

describe('useProjectSelection', () => {
  beforeEach(() => {
    localStorage.clear()
    useAppStore.setState({ currentProjectId: '' })
  })

  it('何も手がかりが無ければ未選択のまま', () => {
    const { result } = renderHook(() => useSelectionWithLocation([A, B]), {
      wrapper: wrapperAt('/wbs'),
    })
    expect(result.current.selected).toBe('')
  })

  it('直前に作業していたプロジェクトを引き継ぐ（画面を移っても選び直さない）', () => {
    useAppStore.setState({ currentProjectId: B.id })
    const { result } = renderHook(() => useSelectionWithLocation([A, B]), {
      wrapper: wrapperAt('/schedule'),
    })
    expect(result.current.selected).toBe(B.id)
  })

  it('クエリパラメータは直前の選択より優先し、以後の「作業中」になる', () => {
    useAppStore.setState({ currentProjectId: B.id })
    const { result } = renderHook(() => useSelectionWithLocation([A, B]), {
      wrapper: wrapperAt(`/wbs?projectId=${A.id}`),
    })
    expect(result.current.selected).toBe(A.id)
    expect(useAppStore.getState().currentProjectId).toBe(A.id)
  })

  it('location.stateはクエリが無いときに使い、直前の選択より優先する', () => {
    useAppStore.setState({ currentProjectId: B.id })
    const { result } = renderHook(() => useSelectionWithLocation([A, B]), {
      wrapper: wrapperAt({
        pathname: '/wbs',
        state: { selectedProjectId: A.id },
      }),
    })
    expect(result.current.selected).toBe(A.id)
  })

  it('候補が後からロードされても初期選択を反映する（ストアの非同期ロード）', () => {
    useAppStore.setState({ currentProjectId: A.id })
    const { result, rerender } = renderHook(
      ({ candidates }) => useSelectionWithLocation(candidates),
      {
        wrapper: wrapperAt('/wbs'),
        initialProps: { candidates: [] as { id: string }[] },
      },
    )
    expect(result.current.selected).toBe('')
    rerender({ candidates: [A, B] })
    expect(result.current.selected).toBe(A.id)
  })

  it('反証: 実在しないid（削除済み・別データ）は選択しない', () => {
    useAppStore.setState({ currentProjectId: 'deleted-project' })
    const { result } = renderHook(() => useSelectionWithLocation([A, B]), {
      wrapper: wrapperAt('/wbs?projectId=also-missing'),
    })
    expect(result.current.selected).toBe('')
  })

  it('選び直すとストアとURLのクエリへ書き戻す', () => {
    const { result } = renderHook(() => useSelectionWithLocation([A, B]), {
      wrapper: wrapperAt(`/wbs?projectId=${A.id}&tab=x`),
    })
    act(() => result.current.select(B.id))
    expect(result.current.selected).toBe(B.id)
    expect(useAppStore.getState().currentProjectId).toBe(B.id)
    // 他のクエリは残す
    expect(result.current.search).toBe(`?projectId=${B.id}&tab=x`)
  })

  it('反証: 手で選び直した後に候補が再ロードされても、初期候補へ巻き戻らない', () => {
    const { result, rerender } = renderHook(
      ({ candidates }) => useSelectionWithLocation(candidates),
      {
        wrapper: wrapperAt(`/wbs?projectId=${A.id}`),
        initialProps: { candidates: [A, B] },
      },
    )
    act(() => result.current.select(B.id))
    rerender({ candidates: [{ ...A }, { ...B }] })
    expect(result.current.selected).toBe(B.id)
  })

  it('同じ画面のままクエリのプロジェクトだけが変わる遷移にも追従する', () => {
    const { result } = renderHook(() => useSelectionWithLocation([A, B]), {
      wrapper: wrapperAt(`/wbs?projectId=${A.id}`),
    })
    expect(result.current.selected).toBe(A.id)
    act(() => {
      result.current.navigate(`/wbs?projectId=${B.id}`)
    })
    expect(result.current.selected).toBe(B.id)
    expect(useAppStore.getState().currentProjectId).toBe(B.id)
  })

  it('反証: 選択を空に戻しても、初期候補へ勝手に巻き戻らない', () => {
    useAppStore.setState({ currentProjectId: A.id })
    const { result, rerender } = renderHook(
      ({ candidates }) => useSelectionWithLocation(candidates),
      { wrapper: wrapperAt('/wbs'), initialProps: { candidates: [A, B] } },
    )
    expect(result.current.selected).toBe(A.id)
    act(() => result.current.select(''))
    rerender({ candidates: [{ ...A }, { ...B }] })
    expect(result.current.selected).toBe('')
  })
})
