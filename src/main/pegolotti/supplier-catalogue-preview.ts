import type { WebContents } from 'electron'
import { withTimeout } from '../../shared/concurrency/promise-timeout-fallback'
import { decodeBrowserScreencastFrame } from '../../shared/browser/screencast/browser-screencast-protocol'
import { acquireElectronDebugger } from '../browser/cdp/debugger/electron-debugger-lease'
import { sendGuestCdpCommand } from '../browser/cdp/debugger/guest-cdp-command'
import { startBrowserScreencast } from '../browser/cdp/screencast/browser-screencast-stream'
import { rendererPublicationThrottle } from '../window/visibility/renderer-publication-throttle'

export type SupplierPortalCatalogue = { title: string; products: string[]; url: string }
type Frame = { jpegBase64: string; url: string }
type PortalPage = { contents: WebContents; close: () => void }
const maxStreamFrameAgeMs = 750
export type SupplierPortalPreview = {
  catalogue: SupplierPortalCatalogue
  currentFrame: () => Promise<Frame | null>
  close: () => void
}

export async function readSupplierPortalDom(contents: WebContents): Promise<string> {
  const { release } = acquireElectronDebugger(contents)
  try {
    const result = await sendGuestCdpCommand(contents, 'DOM.getDocument', { depth: 0 })
    if (!result || typeof result !== 'object' || !('root' in result)) {
      throw new Error('Le document du portail est indisponible.')
    }
    const { root } = result
    if (
      !root ||
      typeof root !== 'object' ||
      !('nodeId' in root) ||
      typeof root.nodeId !== 'number'
    ) {
      throw new Error('Le document du portail est indisponible.')
    }
    const document = await sendGuestCdpCommand(contents, 'DOM.getOuterHTML', {
      nodeId: root.nodeId
    })
    if (
      !document ||
      typeof document !== 'object' ||
      !('outerHTML' in document) ||
      typeof document.outerHTML !== 'string'
    ) {
      throw new Error('Le document du portail est indisponible.')
    }
    return document.outerHTML
  } finally {
    release()
  }
}

export async function createSupplierCataloguePreview(
  { contents, close }: PortalPage,
  {
    url,
    supplierName,
    readCatalogue,
    matchesDocument = (candidate: string) => candidate === url
  }: {
    url: string
    supplierName: string
    readCatalogue: (contents: WebContents) => Promise<SupplierPortalCatalogue>
    matchesDocument?: (candidate: string) => boolean
  },
  signal?: AbortSignal
): Promise<SupplierPortalPreview> {
  const isAvailable = (): boolean =>
    !signal?.aborted &&
    !contents.isDestroyed() &&
    !contents.isCrashed() &&
    matchesDocument(contents.getURL())
  try {
    const catalogue = await readCatalogue(contents)
    if (!isAvailable()) {
      throw new Error(`Le catalogue ${supplierName} est indisponible.`)
    }

    let latest: { frame: Frame; at: number } | null = null
    const remember = (jpegBase64: string): Frame => {
      const frame = { jpegBase64, url }
      latest = { frame, at: performance.now() }
      return frame
    }
    const releasePaint = rendererPublicationThrottle.acquire(contents)
    const stream = await startBrowserScreencast(contents, {
      format: 'jpeg',
      quality: 76,
      maxWidth: 840,
      maxHeight: 600,
      everyNthFrame: 1,
      minFrameIntervalMs: 250,
      holdPaint: () => rendererPublicationThrottle.acquire(contents),
      onFrame: (bytes) => {
        const decoded = isAvailable() && decodeBrowserScreencastFrame(bytes)
        if (decoded) {
          remember(Buffer.from(decoded.image).toString('base64'))
        }
      },
      onError: () => {
        latest = null
      }
    }).catch(() => null)
    if (stream) {
      void stream.done.then(releasePaint)
    }
    let pending: Promise<Frame | null> | undefined
    async function captureHiddenFrame(): Promise<Frame | null> {
      // A hidden Windows compositor can serve the page before emitting screencast events.
      const image = await withTimeout(
        contents.capturePage(undefined, { stayHidden: true }),
        1_500,
        null
      )
      if (!isAvailable() || !image || image.isEmpty()) {
        return null
      }
      const preview = image.getSize().width > 840 ? image.resize({ width: 840 }) : image
      return remember(preview.toJPEG(76).toString('base64'))
    }
    return {
      catalogue,
      currentFrame: async () => {
        if (!isAvailable()) {
          return null
        }
        if (latest && performance.now() - latest.at < maxStreamFrameAgeMs) {
          return latest.frame
        }
        pending ??= captureHiddenFrame().finally(() => {
          pending = undefined
        })
        const snapshot = await pending
        return isAvailable() ? (snapshot ?? latest?.frame ?? null) : null
      },
      close: () => {
        if (stream) {
          stream.stop()
        } else {
          releasePaint()
        }
        close()
      }
    }
  } catch (error) {
    close()
    throw error
  }
}
