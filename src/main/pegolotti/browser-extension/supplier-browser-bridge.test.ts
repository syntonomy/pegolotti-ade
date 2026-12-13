import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { afterEach, describe, expect, it } from 'vitest'
import { SupplierBrowserBridge } from './supplier-browser-bridge'
import {
  getSupplierBrowserCartProvider,
  getSupplierBrowserProvider,
  installSupplierBrowserProvider
} from './supplier-browser-provider'

const origin = 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const clients = new Set<WebSocket>()
const cleanup: (() => void | Promise<void>)[] = []

afterEach(async () => {
  for (const client of clients) {
    client.terminate()
  }
  clients.clear()
  for (const close of cleanup.toReversed()) {
    await close()
  }
  cleanup.length = 0
})

async function createBridge() {
  const directory = await mkdtemp(join(tmpdir(), 'pegolotti-browser-'))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  const bridge = await SupplierBrowserBridge.open(directory, () => true)
  cleanup.push(() => bridge.close())
  const pairing: { endpoint: string; token: string } = JSON.parse(
    Buffer.from(bridge.createPairing().code, 'base64url').toString()
  )
  return { bridge, pairing }
}

function client(endpoint: string, clientOrigin = origin): WebSocket {
  const socket = new WebSocket(endpoint, { origin: clientOrigin })
  clients.add(socket)
  socket.on('error', () => {})
  return socket
}

async function hello(endpoint: string, token: string, clientOrigin = origin) {
  const socket = client(endpoint, clientOrigin)
  await once(socket, 'open')
  const ready = once(socket, 'message')
  socket.send(JSON.stringify({ type: 'hello', token, name: 'Chrome de test' }))
  const [message] = await ready
  const value: { type: string; token?: string } = JSON.parse(message.toString())
  return { socket, ready: value }
}

async function refused(endpoint: string, token: string, clientOrigin = origin) {
  const socket = client(endpoint, clientOrigin)
  const closed = new Promise<number>((resolve) => socket.once('close', (code) => resolve(code)))
  socket.once('open', () =>
    socket.send(JSON.stringify({ type: 'hello', token, name: 'Chrome refusé' }))
  )
  return closed
}

describe('supplier browser pairing and requests', () => {
  it('refuses browser changes during supplier work and keeps the selected mode', async () => {
    const { bridge, pairing } = await createBridge()
    bridge.setChangeGuard(() => false)
    await expect(bridge.setMode('extension')).rejects.toThrow('opérations fournisseur')
    expect(await refused(pairing.endpoint, pairing.token)).toBe(1008)
    expect(bridge.status()).toMatchObject({ mode: 'pegolotti', device: null })
  })

  it('keeps damaged browser settings isolated and keeps carts in Chrome while reads fall back to the built-in window', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'pegolotti-browser-'))
    cleanup.push(() => rm(directory, { recursive: true, force: true }))
    await writeFile(join(directory, 'browser-extension.json'), '{broken')
    const bridge = await SupplierBrowserBridge.open(directory, () => true)
    cleanup.push(() => bridge.close())
    cleanup.push(installSupplierBrowserProvider('restaurant-a', bridge))
    expect(bridge.status()).toMatchObject({ available: false, mode: 'extension', connected: false })
    expect(getSupplierBrowserProvider('restaurant-a')).toBeUndefined()
    await expect(
      getSupplierBrowserCartProvider('restaurant-a')!.request('https://supplier.example/cart')
    ).rejects.toThrow('Ouvrez Chrome')
    await bridge.setMode('pegolotti')
    expect(getSupplierBrowserCartProvider('restaurant-a')).toBeUndefined()
  })

  it('refuses a web page origin and consumes the offer once, pinning the paired extension origin', async () => {
    const { bridge, pairing } = await createBridge()
    await refused(pairing.endpoint, pairing.token, 'https://supplier.example')
    expect(bridge.status().device).toBeNull()
    const paired = await hello(pairing.endpoint, pairing.token)
    expect(paired.ready.type).toBe('ready')
    expect(bridge.status()).toMatchObject({ connected: true, device: { name: 'Chrome de test' } })
    expect(await refused(pairing.endpoint, pairing.token)).toBe(1008)
    expect(
      await refused(
        pairing.endpoint,
        paired.ready.token!,
        'chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
      )
    ).toBe(1008)
    const reconnected = await hello(pairing.endpoint, paired.ready.token!)
    expect(reconnected.ready.type).toBe('ready')
    expect(reconnected.ready.token).toBeUndefined()
  })

  it('uses the selected profile transport and strips session headers from supplier responses', async () => {
    const { bridge, pairing } = await createBridge()
    cleanup.push(installSupplierBrowserProvider('restaurant-a', bridge))
    expect(getSupplierBrowserProvider('restaurant-a')).toBeUndefined()
    await bridge.setMode('extension')
    expect(getSupplierBrowserProvider('restaurant-a')).toBeUndefined()
    const { socket } = await hello(pairing.endpoint, pairing.token)
    expect(getSupplierBrowserProvider('restaurant-b')).toBeUndefined()
    const provider = getSupplierBrowserProvider('restaurant-a')!
    const incoming = once(socket, 'message')
    const response = provider.request('https://supplier.example/catalogue')
    const [wire] = await incoming
    const command = JSON.parse(wire.toString())
    expect(command.command).toEqual({
      kind: 'request',
      method: 'GET',
      url: 'https://supplier.example/catalogue'
    })
    socket.send(
      JSON.stringify({
        type: 'result',
        id: command.id,
        ok: true,
        result: {
          url: 'https://supplier.example/catalogue',
          status: 200,
          headers: {
            'content-type': 'text/plain',
            'set-cookie': 'session=private',
            authorization: 'private'
          },
          body: 'Y2F0YWxvZ3Vl'
        }
      })
    )
    const result = await response
    expect(await result.text()).toBe('catalogue')
    expect(result.headers.get('set-cookie')).toBeNull()
    expect(result.headers.get('authorization')).toBeNull()
    expect(result.url).toBe('https://supplier.example/catalogue')
  })

  it('rejects a response redirected outside the exact requested supplier URL', async () => {
    const { bridge, pairing } = await createBridge()
    await bridge.setMode('extension')
    const { socket } = await hello(pairing.endpoint, pairing.token)
    await bridge.setMode('extension')
    cleanup.push(installSupplierBrowserProvider('restaurant-a', bridge))
    const incoming = once(socket, 'message')
    const response = getSupplierBrowserProvider('restaurant-a')!.request(
      'https://supplier.example/catalogue'
    )
    const rejected = expect(response).rejects.toThrow('Redirection fournisseur non autorisée')
    const [wire] = await incoming
    const command = JSON.parse(wire.toString())
    socket.send(
      JSON.stringify({
        type: 'result',
        id: command.id,
        ok: true,
        result: {
          url: 'https://another.example/catalogue',
          status: 200,
          headers: {},
          body: ''
        }
      })
    )
    await rejected
  })

  it('invalidates an attached tab after reconnecting and rejects pending work on revocation', async () => {
    const { bridge, pairing } = await createBridge()
    await bridge.setMode('extension')
    const paired = await hello(pairing.endpoint, pairing.token)
    cleanup.push(installSupplierBrowserProvider('restaurant-a', bridge))
    const provider = getSupplierBrowserProvider('restaurant-a')!
    const incoming = once(paired.socket, 'message')
    const opened = provider.open('https://supplier.example/account')
    const [wire] = await incoming
    paired.socket.send(
      JSON.stringify({
        type: 'result',
        id: JSON.parse(wire.toString()).id,
        ok: true,
        result: { tabId: 42, url: 'https://supplier.example/account' }
      })
    )
    expect(await opened).toEqual({ tabId: 42, url: 'https://supplier.example/account' })
    await hello(pairing.endpoint, paired.ready.token!)
    await expect(provider.evaluate(42, 'document.title')).rejects.toThrow('rattaché à nouveau')
    const pending = provider.request('https://supplier.example/catalogue')
    const rejected = expect(pending).rejects.toThrow('interrompue')
    await bridge.revoke()
    await rejected
    expect(bridge.status()).toMatchObject({ connected: false, device: null, mode: 'extension' })
    expect(await refused(pairing.endpoint, paired.ready.token!)).toBe(1008)
    await expect(provider.request('https://supplier.example/catalogue')).rejects.toThrow(
      'Ouvrez Chrome'
    )
  })
})
