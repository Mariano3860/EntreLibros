import { describe, expect, test } from 'vitest'

import { logout } from '@src/api/auth/logout.service'

describe('logout service', () => {
  test('does not clear unrelated cookies', async () => {
    document.cookie = 'theme=dark; path=/'
    await logout()
    expect(document.cookie).toContain('theme=dark')
  })
})
