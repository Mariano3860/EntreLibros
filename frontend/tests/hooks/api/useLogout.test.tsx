import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { toast } from 'react-toastify'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import { AuthQueryKeys } from '@src/constants/constants'
import { AuthProvider, useAuth } from '@src/contexts/auth/AuthContext'
import { useLogout } from '@src/hooks/api/useLogout'

const logoutRequest = vi.hoisted(() => vi.fn())
vi.mock('@src/api/auth/logout.service', () => ({ logout: logoutRequest }))
vi.mock('react-toastify', () => ({ toast: { error: vi.fn() } }))

describe('useLogout', () => {
  beforeEach(() => {
    logoutRequest.mockReset()
  })

  test('updates an active auth observer and removes private cached data on success', async () => {
    logoutRequest.mockResolvedValue(undefined)
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity, retry: false } },
    })
    client.setQueryData([AuthQueryKeys.AUTH], {
      id: 1,
      email: 'demo@example.com',
    })
    client.setQueryData(['messages'], ['private'])
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <AuthProvider>{children}</AuthProvider>
        </QueryClientProvider>
      </MemoryRouter>
    )
    const { result } = renderHook(
      () => ({ auth: useAuth(), logout: useLogout(), location: useLocation() }),
      { wrapper }
    )
    expect(result.current.auth.isAuthenticated).toBe(true)
    await act(async () => {
      await result.current.logout.mutateAsync()
    })
    await waitFor(() => expect(result.current.auth.isAuthenticated).toBe(false))
    expect(client.getQueryData(['messages'])).toBeUndefined()
    expect(result.current.location.pathname).toBe('/login')
  })

  test('retains the authenticated state if the logout request fails', async () => {
    logoutRequest.mockRejectedValue(new Error('Network error'))
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity, retry: false } },
    })
    client.setQueryData([AuthQueryKeys.AUTH], {
      id: 1,
      email: 'demo@example.com',
    })
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <AuthProvider>{children}</AuthProvider>
        </QueryClientProvider>
      </MemoryRouter>
    )
    const { result } = renderHook(
      () => ({ auth: useAuth(), logout: useLogout() }),
      { wrapper }
    )
    await expect(result.current.logout.mutateAsync()).rejects.toThrow(
      'Network error'
    )
    expect(result.current.auth.isAuthenticated).toBe(true)
    expect(client.getQueryData([AuthQueryKeys.AUTH])).toMatchObject({ id: 1 })
    expect(toast.error).toHaveBeenCalled()
  })
})
