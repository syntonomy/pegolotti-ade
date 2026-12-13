import type { WebContents } from 'electron'
import { z } from 'zod'
import { acquireElectronDebugger } from '../browser/cdp/debugger/electron-debugger-lease'
import { sendGuestCdpCommand } from '../browser/cdp/debugger/guest-cdp-command'
import { SUPPLIER_PORTAL_DOM_WORLD_ID } from './supplier-portal-dom-world'

const frameTree = z.object({
  frameTree: z.object({
    frame: z.object({ id: z.string().min(1), loaderId: z.string().min(1), url: z.string() })
  })
})
const world = z.object({ executionContextId: z.number().int().positive() })
const evaluation = z.object({
  result: z.object({ value: z.unknown().optional() }),
  exceptionDetails: z.unknown().optional()
})

export async function readSupplierPortalIsolatedScript(
  contents: WebContents,
  code: string
): Promise<unknown> {
  if (!contents.isLoading()) {
    return contents.executeJavaScriptInIsolatedWorld(SUPPLIER_PORTAL_DOM_WORLD_ID, [{ code }])
  }
  const { release } = acquireElectronDebugger(contents)
  const location = contents.getURL()
  const readFrame = async () =>
    frameTree.parse(await sendGuestCdpCommand(contents, 'Page.getFrameTree', {})).frameTree.frame
  try {
    const before = await readFrame()
    if (before.url !== location) {
      throw new Error('Le document fournisseur a changé pendant sa lecture.')
    }
    const { executionContextId } = world.parse(
      await sendGuestCdpCommand(contents, 'Page.createIsolatedWorld', {
        frameId: before.id,
        worldName: 'pegolotti-supplier-dom'
      })
    )
    const result = evaluation.parse(
      await sendGuestCdpCommand(contents, 'Runtime.evaluate', {
        expression: code,
        contextId: executionContextId,
        returnByValue: true,
        timeout: 5000
      })
    )
    const after = await readFrame()
    if (
      result.exceptionDetails !== undefined ||
      contents.isDestroyed() ||
      contents.getURL() !== location ||
      after.id !== before.id ||
      after.loaderId !== before.loaderId ||
      after.url !== location
    ) {
      throw new Error('Le document fournisseur ne peut pas être lu dans son contexte isolé.')
    }
    return result.result.value
  } finally {
    release()
  }
}
