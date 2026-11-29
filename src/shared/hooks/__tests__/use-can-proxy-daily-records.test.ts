import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuthUser } from '@/shared/types'
import { useAuthStore } from '@/stores/auth-store'
import { useCanProxyDailyRecords } from '../use-can-proxy-daily-records'

function buildUser(role: AuthUser['role']): AuthUser {
  return {
    id: crypto.randomUUID(),
    email: 'user@example.com',
    name: 'テストユーザー',
    role,
  }
}

describe('useCanProxyDailyRecords（日次の作業記録の代理入力）', () => {
  beforeEach(() => {
    useAuthStore.setState({ currentUser: null })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it.each(['admin', 'manager'] as const)(
    'postgresモードの%sは代理入力できる',
    (role) => {
      vi.stubEnv('VITE_STORAGE_MODE', 'postgres')
      useAuthStore.setState({ currentUser: buildUser(role) })
      const { result } = renderHook(() => useCanProxyDailyRecords())
      expect(result.current).toBe(true)
    },
  )

  it.each(['editor', 'viewer', 'partner'] as const)(
    '反証: postgresモードの%sは代理入力できない',
    (role) => {
      vi.stubEnv('VITE_STORAGE_MODE', 'postgres')
      useAuthStore.setState({ currentUser: buildUser(role) })
      const { result } = renderHook(() => useCanProxyDailyRecords())
      expect(result.current).toBe(false)
    },
  )

  it('反証: 未ログインはフェイルクローズで代理入力できない', () => {
    vi.stubEnv('VITE_STORAGE_MODE', 'postgres')
    const { result } = renderHook(() => useCanProxyDailyRecords())
    expect(result.current).toBe(false)
  })

  // 本機能は postgres 専用（D12）。local モードでは画面自体を出さないため、
  // 管理画面の判定（local は常に許可）と違って false に倒す
  it('反証: localモードでは admin 相当でも代理入力の対象外（false）', () => {
    vi.stubEnv('VITE_STORAGE_MODE', 'local')
    useAuthStore.setState({ currentUser: buildUser('admin') })
    const { result } = renderHook(() => useCanProxyDailyRecords())
    expect(result.current).toBe(false)
  })
})
