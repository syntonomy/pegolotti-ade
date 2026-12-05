import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { expect, it, vi } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { declarativeAccount } from './declarative-supplier-payloads'
import { readConnectorResponse } from './declarative-supplier-response'
import { readSupplierRenderedNetwork } from './supplier-portal-rendered-network'
import { SupplierLoginRequired } from './supplier-adapter'
import { SupplierPortalContractError, SupplierPortalHttpError } from './supplier-failure-log'

vi.mock('../browser/cdp/debugger/electron-debugger-lease', () => ({
  acquireElectronDebugger: () => ({ release() {} })
}))
vi.mock('../browser/cdp/debugger/guest-cdp-command', () => ({
  sendGuestCdpCommand: (contents: WebContents, method: string) =>
    contents.debugger.sendCommand(method)
}))

const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
  version: 1,
  name: 'Fournisseur rendu fictif',
  origin: 'https://rendered.example.com',
  loginPath: '/login',
  mode: 'catalogue-read-only',
  catalogueCoverage: 'partial',
  routes: { account: '/account', catalogue: '/catalogue' },
  invoiceImport: { mode: 'manual', reason: 'Factures manuelles.' },
  orderSource: 'invoice',
  checkout: { state: 'unavailable', reason: 'Aucun panier vérifié.' },
  renderedNetwork: { account: { pagePath: '/account', responsePath: '/buyer-data' } },
  recipe: {
    account: { id: 'fixture-account', authenticated: true },
    catalogueFirst: { products: [], nextCursor: null }
  }
})

function readAccount(status: number, body: unknown) {
  return readConnectorResponse(
    {
      read: async () => {
        throw new Error('Unrendered read refused')
      },
      readJson: async () => {
        throw new Error('Unrendered read refused')
      },
      readRenderedNetwork: (pagePath, responsePath, project) =>
        readSupplierRenderedNetwork(
          manifest.origin,
          pagePath,
          responsePath,
          new AbortController().signal,
          async (url, _signal, beforeOpen) => {
            const debuggerPort = Object.assign(new EventEmitter(), {
              sendCommand: async () => ({ body: JSON.stringify(body) })
            })
            // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this Electron fixture supplies the CDP events/body and page URL consumed by the reader.
            const contents = { debugger: debuggerPort, getURL: () => url } as unknown as WebContents
            const close = await beforeOpen(contents)
            const target = new URL(responsePath, manifest.origin).href
            debuggerPort.emit('message', undefined, 'Network.requestWillBeSent', {
              requestId: 'account',
              type: 'XHR',
              request: { url: target, method: 'GET' }
            })
            debuggerPort.emit('message', undefined, 'Network.responseReceived', {
              requestId: 'account',
              response: { url: target, status, mimeType: 'application/json' }
            })
            debuggerPort.emit('message', undefined, 'Network.loadingFinished', {
              requestId: 'account',
              encodedDataLength: 20
            })
            return { contents, close }
          },
          project
        )
    },
    manifest,
    'account',
    '/account',
    declarativeAccount
  )
}

it('keeps rendered HTTP 401 as a reconnect requirement', async () => {
  await expect(readAccount(401, {})).rejects.toBeInstanceOf(SupplierLoginRequired)
})

it('keeps a rendered HTTP 403 as an access refusal', async () => {
  await expect(readAccount(403, {})).rejects.toBeInstanceOf(SupplierPortalHttpError)
})

it('keeps a rendered signed-out account without an id as a reconnect requirement', async () => {
  await expect(readAccount(200, { authenticated: false })).rejects.toBeInstanceOf(
    SupplierLoginRequired
  )
})

it('refuses a rendered signed-in claim without an account id', async () => {
  await expect(readAccount(200, { authenticated: true })).rejects.toBeInstanceOf(
    SupplierPortalContractError
  )
})

it('returns a rendered authenticated account with its observed id', async () => {
  await expect(readAccount(200, { id: 'fixture-account', authenticated: true })).resolves.toEqual({
    id: 'fixture-account',
    authenticated: true
  })
})
