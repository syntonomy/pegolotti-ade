import { createServer } from 'node:http'
import { session } from 'electron'
import { expect, it, vi } from 'vitest'
import { resolveNativeEditTarget } from '../menu/app-menu-selection-item'
import { createSupplierPortalWindow } from './supplier-portal-window'

const popup = vi.hoisted(
  (): {
    open?: (input: Electron.HandlerDetails) => Electron.WindowOpenHandlerResponse
  } => ({})
)

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    BrowserWindow: class extends EventEmitter {
      private url = 'https://portal.example.com/'
      private destroyed = false
      private contents = Object.assign(new EventEmitter(), {
        isDestroyed: () => this.destroyed,
        mainFrame: { url: this.url, parent: null },
        getURL: () => {
          if (this.destroyed) {
            throw new TypeError('Object has been destroyed')
          }
          return this.url
        },
        setWindowOpenHandler(handler: NonNullable<typeof popup.open>) {
          popup.open = handler
        }
      })
      get webContents() {
        if (this.destroyed) {
          throw new TypeError('Object has been destroyed')
        }
        return this.contents
      }
      isDestroyed() {
        return this.destroyed
      }
      destroy() {
        this.destroyed = true
        this.contents.emit('destroyed')
        this.emit('closed')
      }
      async loadURL(url: string, options: Electron.LoadURLOptions = {}) {
        if (this.destroyed) {
          throw new TypeError('Object has been destroyed')
        }
        this.url = url
        const headers = new Headers()
        for (const header of options.extraHeaders?.split('\n') ?? []) {
          const separator = header.indexOf(':')
          headers.set(header.slice(0, separator), header.slice(separator + 1).trim())
        }
        const referrer = options.httpReferrer
        if (referrer) {
          headers.set('Referer', typeof referrer === 'string' ? referrer : referrer.url)
        }
        const body =
          options.postData &&
          Buffer.concat(
            options.postData.map((part) => {
              if (part.type !== 'rawData') {
                throw new Error('The fictional browser accepts only in-memory form data.')
              }
              return part.bytes
            })
          )
        await fetch(url, { method: options.postData ? 'POST' : 'GET', headers, body })
      }
    },
    webContents: { getFocusedWebContents: () => null },
    session: { fromPartition: () => ({}) },
    Menu: {}
  }
})

it.each([
  {
    contentType: 'application/x-www-form-urlencoded',
    boundary: undefined,
    body: 'restaurant=fiche-fictive',
    expectedContentType: 'application/x-www-form-urlencoded'
  },
  {
    contentType: 'multipart/form-data',
    boundary: 'fictional-form-boundary',
    body: '--fictional-form-boundary\r\nContent-Disposition: form-data; name="restaurant"\r\n\r\nfiche-fictive\r\n--fictional-form-boundary--\r\n',
    expectedContentType: 'multipart/form-data; boundary=fictional-form-boundary'
  }
])(
  'delivers an admitted $contentType form with its body and referrer and denies other destinations',
  async ({ contentType, boundary, body, expectedContentType }) => {
    const received = Promise.withResolvers<{
      method: string | undefined
      body: string
      referrer: string | undefined
      contentType: string | undefined
    }>()
    const server = createServer(async (request, response) => {
      const chunks: Buffer[] = []
      for await (const chunk of request) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      }
      response.end('Fictional login form accepted')
      received.resolve({
        method: request.method,
        body: Buffer.concat(chunks).toString('utf8'),
        referrer: request.headers.referer,
        contentType: request.headers['content-type']
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const address = server.address()
      if (!address || typeof address === 'string') {
        throw new Error('The fictional login endpoint must have a loopback port.')
      }
      const destination = `http://127.0.0.1:${address.port}/authorize`
      const portal = createSupplierPortalWindow(
        'Fournisseur fictif',
        session.fromPartition('supplier-popup-fixture'),
        (event, source) => source === 'https://portal.example.com/' && event.url === destination
      )
      const form: Electron.HandlerDetails = {
        url: destination,
        frameName: '_blank',
        features: '',
        disposition: 'new-window',
        referrer: { url: 'https://portal.example.com/', policy: 'unsafe-url' },
        postBody: { contentType, boundary, data: [{ type: 'rawData', bytes: Buffer.from(body) }] }
      }
      expect(popup.open?.({ ...form, url: 'https://unobserved.example.org/' })).toEqual({
        action: 'deny'
      })
      expect(portal.webContents.getURL()).toBe('https://portal.example.com/')
      expect(popup.open?.(form)).toEqual({ action: 'deny' })
      expect(await received.promise).toEqual({
        method: 'POST',
        body,
        referrer: 'https://portal.example.com/',
        contentType: expectedContentType
      })
      expect(portal.webContents.getURL()).toBe(destination)
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      )
    }
  }
)

it('keeps supplier form editing in its own web contents instead of the app renderer', () => {
  const portal = createSupplierPortalWindow(
    'Fournisseur fictif',
    session.fromPartition('supplier-edit-fixture'),
    () => false
  )

  expect(resolveNativeEditTarget(portal)).toBe(portal.webContents)
})

it('denies delayed navigation and popup events after the supplier window is destroyed', () => {
  const portal = createSupplierPortalWindow(
    'Fournisseur fictif',
    session.fromPartition('supplier-destroyed-fixture'),
    () => true
  )
  const contents = portal.webContents
  const delayedPopup = popup.open!
  portal.destroy()
  for (const name of ['will-frame-navigate', 'will-navigate', 'will-redirect']) {
    let prevented = false
    expect(() =>
      contents.emit(name, {
        url: 'https://portal.example.com/login',
        isMainFrame: true,
        preventDefault: () => {
          prevented = true
        }
      })
    ).not.toThrow()
    expect(prevented).toBe(true)
  }
  expect(
    delayedPopup({
      url: 'https://portal.example.com/login',
      frameName: '_blank',
      features: '',
      disposition: 'new-window',
      referrer: { url: 'https://portal.example.com/', policy: 'unsafe-url' }
    })
  ).toEqual({ action: 'deny' })
  expect(portal.isDestroyed()).toBe(true)
})
