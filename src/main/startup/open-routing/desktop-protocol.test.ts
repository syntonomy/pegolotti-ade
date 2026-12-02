import { describe, expect, it, vi } from 'vitest'
import { DeepLinkState } from '../deep-link-state'
import { normalizeDesktopDeepLink } from './orca-deep-link-url'
import { registerDesktopProtocolClient } from './orca-protocol-registration'

describe('desktop protocol identity', () => {
  it('registers only the Pegolotti protocol on a packaged Windows desktop', () => {
    const app = {
      isPackaged: true,
      isDefaultProtocolClient: vi.fn(() => false),
      setAsDefaultProtocolClient: vi.fn(() => true)
    }
    expect(registerDesktopProtocolClient(app, { platform: 'win32', desktopLaunch: false })).toBe(
      false
    )
    expect(registerDesktopProtocolClient(app, { platform: 'win32', desktopLaunch: true })).toBe(
      true
    )
    expect(app.setAsDefaultProtocolClient.mock.calls).toEqual([['pegolotti-ade']])
  })

  it('opens product URLs through the same routing as explicit legacy links', () => {
    const links = new DeepLinkState()
    const productUrl = 'pegolotti-ade://skills/share/SharePackage42'
    const legacyUrl = 'orca://bots/share/k7Qm1xR9vTb4'
    expect(links.capture([productUrl, legacyUrl].map(normalizeDesktopDeepLink))).toBe(true)
    expect(links.consumeSkillShare()).toBe('SharePackage42')
    expect(links.consumeBotShare()).toBe('k7Qm1xR9vTb4')
  })
})
