import { describe, expect, it } from 'vitest'
import { shouldQuitWhenAllWindowsClosed } from './window-all-closed-quit-policy'

const opened = { isQuitting: false, isServeMode: false, hasOpenedMainWindow: true }

describe('shouldQuitWhenAllWindowsClosed', () => {
  it('keeps a Pegolotti profile running on Windows while collections stay on', () => {
    expect(
      shouldQuitWhenAllWindowsClosed({
        ...opened,
        platform: 'win32',
        pegolottiKeepCollecting: true
      })
    ).toBe(false)
  })

  it('quits a Pegolotti profile on Linux, which has no tray to show it still runs', () => {
    expect(
      shouldQuitWhenAllWindowsClosed({
        ...opened,
        platform: 'linux',
        pegolottiKeepCollecting: true
      })
    ).toBe(true)
  })

  it('quits a Pegolotti profile on macOS when the owner turned collections off', () => {
    expect(
      shouldQuitWhenAllWindowsClosed({
        ...opened,
        platform: 'darwin',
        pegolottiKeepCollecting: false
      })
    ).toBe(true)
  })
})
