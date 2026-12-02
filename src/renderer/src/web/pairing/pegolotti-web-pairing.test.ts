import { afterEach, expect, it, vi } from 'vitest'
import { connectPegolottiWeb, takePegolottiWebPairingInput } from './pegolotti-web-pairing'

vi.mock('../runtime/security/web-device-key-support', () => ({
  readWebDeviceKeySupport: () => 'persistent'
}))

const openSocket = vi.hoisted(() => vi.fn())
vi.mock('../runtime/client/web-runtime-client', () => ({
  WebRuntimeClient: class {
    constructor() {
      openSocket()
    }
  }
}))

function offer(endpoint: string, scope = 'mobile'): string {
  return Buffer.from(
    JSON.stringify({
      v: 2,
      endpoint,
      scope,
      publicKeyB64: 'host-key',
      deviceToken: 'secret'
    })
  ).toString('base64url')
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('refuses a downgrade, a different peer, another route and a full-access code before opening a socket', async () => {
  vi.stubGlobal('window', {
    isSecureContext: true,
    location: new URL('https://local.test/pegolotti')
  })
  const signal = new AbortController().signal
  await expect(
    connectPegolottiWeb(offer('ws://local.test/pegolotti-rpc'), signal)
  ).rejects.toThrow()
  await expect(
    connectPegolottiWeb(offer('wss://other.test/pegolotti-rpc'), signal)
  ).rejects.toThrow()
  await expect(connectPegolottiWeb(offer('wss://local.test/other'), signal)).rejects.toThrow()
  await expect(
    connectPegolottiWeb(offer('wss://local.test/pegolotti-rpc', 'runtime'), signal)
  ).rejects.toThrow()
  expect(openSocket).not.toHaveBeenCalled()
})

it('takes only fragment credentials and clears both fragment and query before authentication', () => {
  const replaceState = vi.fn()
  vi.stubGlobal('document', { title: 'Pegolotti' })
  vi.stubGlobal('window', {
    isSecureContext: true,
    location: new URL('https://local.test/pegolotti?pairing=old#pairing=one-time'),
    history: { replaceState }
  })
  expect(takePegolottiWebPairingInput()).toBe('one-time')
  expect(replaceState).toHaveBeenCalledWith(null, 'Pegolotti', 'https://local.test/pegolotti')
})

it('reads the native loopback link and refuses a plain HTTP page on another device', () => {
  vi.stubGlobal('document', { title: 'Pegolotti' })
  vi.stubGlobal('window', {
    isSecureContext: true,
    location: new URL('http://127.0.0.1:6768/pegolotti#pairing=one-time'),
    history: { replaceState: vi.fn() }
  })
  expect(takePegolottiWebPairingInput()).toBe('one-time')
  window.location.href = 'http://192.168.1.5:6768/pegolotti#pairing=one-time'
  expect(takePegolottiWebPairingInput()).toBe('')
})
