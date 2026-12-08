import { EventEmitter } from 'node:events'
import { setImmediate } from 'node:timers/promises'
import type { BrowserWindow } from 'electron'
import { expect, it, vi } from 'vitest'
import { loadSupplierPreviewDocument } from './supplier-portal-preview-requests'

vi.mock('electron', () => ({}))

it('makes the committed supplier DOM available while assets remain pending and tolerates their late abort', async () => {
  const url = 'https://supplier.example.com/panier?action=show'
  const assets = Promise.withResolvers<void>()
  let location = 'about:blank'
  let destroyed = false
  let available = false
  let failure: unknown
  const contents = Object.assign(new EventEmitter(), {
    isDestroyed: () => destroyed,
    isCrashed: () => false,
    isLoadingMainFrame: () => true,
    getURL: () => location
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the loader uses only this fixture window's events, contents and load promise.
  const window = Object.assign(new EventEmitter(), {
    webContents: contents,
    loadURL(target: string) {
      location = target
      contents.emit('did-start-navigation', {
        isMainFrame: true,
        isSameDocument: false,
        url: target
      })
      return assets.promise
    }
  }) as unknown as BrowserWindow
  const opened = loadSupplierPreviewDocument(window, url, 'Fournisseur', {
    enableScripts: true
  }).then(
    () => {
      available = true
    },
    (error: unknown) => {
      failure = error
    }
  )
  try {
    contents.emit('did-navigate', {}, url, 200, 'OK')
    contents.emit('dom-ready')
    await setImmediate()
    expect(available).toBe(true)
    assets.reject(Object.assign(new Error('ERR_ABORTED'), { code: 'ERR_ABORTED' }))
    await opened
    await setImmediate()
    expect(failure).toBeUndefined()
  } finally {
    assets.reject(new Error('Fixture closed'))
    destroyed = true
    contents.emit('destroyed')
    window.emit('closed')
    await opened
  }
})
