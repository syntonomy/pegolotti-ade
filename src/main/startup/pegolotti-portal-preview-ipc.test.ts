import { expect, it, vi } from 'vitest'
import { PEGOLOTTI_PORTAL_PREVIEW_CHANNEL } from '../../shared/pegolotti-portal-preview'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { SupplierPortalPreview } from '../pegolotti/supplier-catalogue-preview'
import {
  offerBasketPortalPreview,
  registerPegolottiPortalPreviewIpc
} from './pegolotti-portal-preview-ipc'

const fixture = vi.hoisted(() => ({
  handle: vi.fn(),
  bot: { id: 'buyer', folderWorkspaceId: 'purchasing-workspace' },
  active: { profile: { id: 'restaurant' } }
}))
vi.mock('electron', () => ({ ipcMain: { handle: fixture.handle } }))
vi.mock('./pegolotti-main-window', () => ({ requirePegolottiMainWindow: () => {} }))
vi.mock('./main-process-state', () => ({
  mainProcessState: {
    activeOrcaProfile: fixture.active,
    runtime: { bots: { list: () => [fixture.bot] } }
  }
}))
vi.mock('../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => undefined
}))

it('opens only on an authorized viewing request and drops a frame from a replaced supplier', async () => {
  const canRead = vi.fn(() => false)
  registerPegolottiPortalPreviewIpc(canRead)
  const handle = fixture.handle.mock.calls.find(
    ([channel]) => channel === PEGOLOTTI_PORTAL_PREVIEW_CHANNEL
  )?.[1]
  const read = () => handle({}, { botId: fixture.bot.id })
  const ready = Promise.withResolvers<SupplierPortalPreview>()
  const frame = Promise.withResolvers<{ jpegBase64: string; url: string }>()
  const currentFrame = vi.fn(() => frame.promise)
  const close = vi.fn()
  const open = vi.fn((_signal: AbortSignal) => ready.promise)
  const stop = offerBasketPortalPreview({
    profileId: 'restaurant',
    botId: fixture.bot.id,
    workspaceId: folderWorkspaceKey(fixture.bot.folderWorkspaceId),
    supplierId: 'metro',
    supplierName: 'METRO',
    isCurrent: () => true,
    open
  })
  try {
    expect(await read()).toBeNull()
    expect(open).not.toHaveBeenCalled()
    canRead.mockReturnValue(true)
    expect(await read()).toBeNull()
    expect(open).toHaveBeenCalledOnce()
    ready.resolve({
      catalogue: { title: 'METRO', products: [], url: 'https://shop.metro.fr/shop' },
      currentFrame,
      close
    })
    await Promise.resolve()
    await Promise.resolve()
    const pending = read()
    expect(currentFrame).toHaveBeenCalledOnce()
    stop()
    expect(open.mock.calls[0]?.[0].aborted).toBe(true)
    expect(close).toHaveBeenCalledOnce()
    frame.resolve({ jpegBase64: 'unused-old-frame', url: 'https://shop.metro.fr/shop' })
    expect(await pending).toBeNull()
  } finally {
    stop()
  }
})
