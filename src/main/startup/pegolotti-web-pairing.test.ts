import { afterEach, expect, it, vi } from 'vitest'
import { parsePairingCode } from '../../shared/remote-runtime/pairing/pairing'
import {
  createPegolottiWebPairing,
  getPegolottiWebPairingAvailability
} from './pegolotti-web-pairing'

const addDevice = vi.hoisted(() =>
  vi.fn(() => ({
    deviceId: 'paired-device',
    token: 'test-token',
    offerExpiresAt: 1_800_000_000_000
  }))
)

vi.mock('./main-process-state', () => ({
  mainProcessState: {
    activeOrcaProfile: { profile: { id: 'restaurant' } },
    runtimeRpc: {
      getWebSocketEndpoint: () => 'ws://0.0.0.0:6791',
      getDeviceRegistry: () => ({ addDevice, listDevices: () => [] }),
      getE2EEPublicKey: () => 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='
    }
  }
}))

vi.mock('./serve-launch/main-process-serve', () => ({
  getBundledWebClientRoot: () => 'bundled-web'
}))

afterEach(() => {
  vi.unstubAllEnvs()
  addDevice.mockClear()
})

function readOffer(url: string) {
  const page = new URL(url)
  const token = new URLSearchParams(page.hash.slice(1)).get('pairing') ?? ''
  return { page, offer: parsePairingCode(token) }
}

it('uses the native listener locally and opts into HTTPS only for an explicit destination', async () => {
  vi.stubEnv('PEGOLOTTI_WEB_HTTPS_ORIGIN', 'https://companion.example.test')
  expect(await getPegolottiWebPairingAvailability()).toEqual({ local: true, otherDevice: true })

  const local = await createPegolottiWebPairing()
  expect(readOffer(local.url)).toMatchObject({
    page: { origin: 'http://127.0.0.1:6791', pathname: '/pegolotti' },
    offer: { endpoint: 'ws://127.0.0.1:6791/pegolotti-rpc', scope: 'mobile' }
  })
  expect(local.qrDataUrl).toBeNull()

  const otherDevice = await createPegolottiWebPairing('other-device')
  expect(readOffer(otherDevice.url)).toMatchObject({
    page: { origin: 'https://companion.example.test', pathname: '/pegolotti' },
    offer: { endpoint: 'wss://companion.example.test/pegolotti-rpc', scope: 'mobile' }
  })
  expect(otherDevice.qrDataUrl?.startsWith('data:image/png;')).toBe(true)
  expect(addDevice).toHaveBeenLastCalledWith(
    expect.any(String),
    'mobile',
    'this-computer',
    [],
    expect.objectContaining({ pegolottiWebProfileId: 'restaurant' })
  )
})

it.each([
  '',
  'http://companion.example.test',
  'https://companion.example.test/path',
  'https://127.0.0.1'
])('refuses to mint another-device credentials for %j', async (origin) => {
  vi.stubEnv('PEGOLOTTI_WEB_ORIGIN', 'https://old-pilot.example.test')
  vi.stubEnv('PEGOLOTTI_WEB_HTTPS_ORIGIN', origin)
  expect(await getPegolottiWebPairingAvailability()).toEqual({ local: true, otherDevice: false })
  await expect(createPegolottiWebPairing('other-device')).rejects.toThrow()
  expect(addDevice).not.toHaveBeenCalled()
})
