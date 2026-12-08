import type { WebContents } from 'electron'
import { expect, it } from 'vitest'
import { readSupplierPortalIsolatedScript } from './supplier-portal-isolated-script'
import { supplierPortalLoginObservation } from './supplier-portal-login-observation'

function portal(replaceDocument: boolean) {
  let loaderId = 'original-document'
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this fixture implements the CDP and page lifecycle surface used by the isolated supplier reader.
  return {
    id: 930,
    isDestroyed: () => false,
    isLoading: () => true,
    getURL: () => 'https://supplier.example.com/compte',
    executeJavaScriptInIsolatedWorld: async () => {
      throw new Error('Electron execution is suspended while assets are pending')
    },
    debugger: {
      isAttached: () => true,
      sendCommand: async (method: string, params: Record<string, unknown>) => {
        if (method === 'Page.getFrameTree') {
          return {
            frameTree: {
              frame: { id: 'main-frame', loaderId, url: 'https://supplier.example.com/compte' }
            }
          }
        }
        if (method === 'Page.createIsolatedWorld') {
          if (params.frameId !== 'main-frame' || params.grantUniveralAccess === true) {
            throw new Error('Untrusted world requested')
          }
          return { executionContextId: 42 }
        }
        if (method === 'Runtime.evaluate') {
          if (params.contextId !== 42) {
            throw new Error('Main-world evaluation refused')
          }
          if (replaceDocument) {
            loaderId = 'replacement-document'
          }
          return { result: { value: { challenge: false, signOut: true } } }
        }
        throw new Error('Unsupported fixture command')
      }
    }
  } as unknown as WebContents
}

it('reads supplier authentication in an isolated context while Electron execution waits for assets', async () => {
  await expect(
    readSupplierPortalIsolatedScript(portal(false), supplierPortalLoginObservation)
  ).resolves.toEqual({ challenge: false, signOut: true })
})

it('refuses the result when a different document replaces the same URL during its isolated read', async () => {
  await expect(
    readSupplierPortalIsolatedScript(portal(true), supplierPortalLoginObservation)
  ).rejects.toThrow()
})
