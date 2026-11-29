import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { useAppStore } from '@/stores'

/**
 * プロジェクト単位の画面（サマリー・見積・WBS・スケジュール・アサイン）で共有する
 * 「作業中のプロジェクト」の選択状態。
 *
 * 初期選択の優先順位（決定論）:
 * 1. クエリパラメータ `?projectId=`（他画面からのリンク・URL共有）
 * 2. `location.state.selectedProjectId`（旧来の画面遷移）
 * 3. 直前に作業していたプロジェクト（app-storeに永続化）
 *
 * プロジェクトはストアのロード完了まで`candidates`が空のため、候補idだけを先に確定し、
 * `candidates`に実在すると分かった時点で一度だけ反映する。実在しないid（削除済み・
 * 別データへ切替後）は反映しない。
 *
 * 選択を変えるとapp-storeとURLのクエリ（replace）へ書き戻す。リロードしても、
 * サイドバーやタブで別画面へ移っても同じプロジェクトが開く。
 */
export function useProjectSelection(
  candidates: readonly { id: string }[],
): [string, (projectId: string) => void] {
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const setCurrentProjectId = useAppStore((s) => s.setCurrentProjectId)

  const [initialCandidate] = useState(
    () =>
      searchParams.get('projectId') ||
      (location.state as { selectedProjectId?: string } | null)
        ?.selectedProjectId ||
      useAppStore.getState().currentProjectId ||
      '',
  )
  const [selectedProjectId, setSelected] = useState('')

  const select = useCallback(
    (projectId: string) => {
      setSelected(projectId)
      setCurrentProjectId(projectId)
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (projectId) next.set('projectId', projectId)
          else next.delete('projectId')
          return next
        },
        { replace: true, state: location.state },
      )
    },
    [setCurrentProjectId, setSearchParams, location.state],
  )

  // ロード完了後に初期候補を一度だけ反映する。refで「反映済み」を持つのは、
  // 後から選択が空に戻っても初期候補へ勝手に巻き戻さないため
  const initialApplied = useRef(false)
  useEffect(() => {
    if (initialApplied.current) return
    if (selectedProjectId) {
      initialApplied.current = true
      return
    }
    if (initialCandidate && candidates.some((p) => p.id === initialCandidate)) {
      initialApplied.current = true
      setSelected(initialCandidate)
      // リンクで開いたプロジェクトも「作業中」として次の画面へ引き継ぐ
      setCurrentProjectId(initialCandidate)
    }
  }, [candidates, selectedProjectId, initialCandidate, setCurrentProjectId])

  // 同じ画面のまま `?projectId=` だけが変わる遷移（横断検索から同じ画面の別プロジェクトへ等）
  // にも追従する。「クエリの値が変わった瞬間」だけ反応する: 自分でselectした直後は
  // 状態が先・URLが後に変わるため、単純な不一致で判定すると選択を巻き戻してしまう
  const queryProjectId = searchParams.get('projectId') ?? ''
  const lastQueryProjectId = useRef(queryProjectId)
  useEffect(() => {
    if (queryProjectId === lastQueryProjectId.current) return
    lastQueryProjectId.current = queryProjectId
    if (
      queryProjectId &&
      queryProjectId !== selectedProjectId &&
      candidates.some((p) => p.id === queryProjectId)
    ) {
      setSelected(queryProjectId)
      setCurrentProjectId(queryProjectId)
    }
  }, [queryProjectId, selectedProjectId, candidates, setCurrentProjectId])

  return [selectedProjectId, select]
}
