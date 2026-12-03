import { ipcMain } from 'electron'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiMainWindow } from './pegolotti-main-window'
import { encodePairingOffer } from '../../shared/remote-runtime/pairing/pairing'
import { PAIRING_OFFER_VERSION } from '../../shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import { encodeMobilePairingQr } from '../runtime/rpc/server/pairing/mobile-pairing-qr'
import {
  isPegolottiWebLoopback,
  PEGOLOTTI_WEB_PATH,
  PEGOLOTTI_WEB_OFFER_TTL_MS,
  PEGOLOTTI_WEB_RPC_PATH,
  type PegolottiWebDevice,
  type PegolottiWebPairing,
  type PegolottiWebPairingAvailability
} from '../../shared/pegolotti-web'
import type { DeviceEntry } from '../runtime/rpc/server/pairing/device-entry'
import { getBundledWebClientRoot } from './serve-launch/main-process-serve'

export function registerPegolottiWebPairingIpc(): void {
  ipcMain.handle('pegolotti:getWebPairingAvailability', (event) => {
    requirePegolottiMainWindow(event)
    return getPegolottiWebPairingAvailability()
  })
  ipcMain.handle('pegolotti:createWebPairing', (event, target: unknown) => {
    requirePegolottiMainWindow(event)
    return createPegolottiWebPairing(target)
  })
  ipcMain.handle('pegolotti:listWebDevices', (event) => {
    requirePegolottiMainWindow(event)
    return listPegolottiWebDevices()
  })
  ipcMain.handle('pegolotti:revokeWebDevice', (event, deviceId: unknown) => {
    requirePegolottiMainWindow(event)
    return revokePegolottiWebDevice(deviceId)
  })
}

function isPegolottiWebDevice(device: DeviceEntry, profileId: string): boolean {
  return (
    device.scope === 'mobile' &&
    device.credentialKind === 'device-key' &&
    device.pegolottiWebProfileId === profileId &&
    device.lastSourceClass !== undefined
  )
}

export function listPegolottiWebDevices(): PegolottiWebDevice[] {
  const profileId = state.activeOrcaProfile?.profile.id
  const registry = state.runtimeRpc?.getDeviceRegistry()
  if (!profileId || !registry) {
    throw new Error('Les appareils Pegolotti sont indisponibles sur ce poste.')
  }
  return registry
    .listDevices()
    .filter((device) => isPegolottiWebDevice(device, profileId))
    .map(({ deviceId, name, pairedAt, lastSeenAt }) => ({ deviceId, name, pairedAt, lastSeenAt }))
}

export async function revokePegolottiWebDevice(deviceId: unknown): Promise<boolean> {
  const profileId = state.activeOrcaProfile?.profile.id
  const runtime = state.runtimeRpc
  if (!profileId || !runtime || typeof deviceId !== 'string') {
    return false
  }
  const device = runtime.getDeviceRegistry()?.getDevice(deviceId)
  return device && isPegolottiWebDevice(device, profileId)
    ? runtime.revokeMobileDevice(device.deviceId)
    : false
}

function pegolottiWebLocalEndpoint(endpoint: string): URL | null {
  const url = new URL(PEGOLOTTI_WEB_RPC_PATH, endpoint)
  if (url.hostname === '0.0.0.0') {
    url.hostname = '127.0.0.1'
  }
  return url.protocol === 'ws:' && isPegolottiWebLoopback(url.hostname) ? url : null
}

function pegolottiWebHttpsEndpoint(): URL | null {
  const value = process.env.PEGOLOTTI_WEB_HTTPS_ORIGIN
  if (!value) {
    return null
  }
  try {
    const origin = new URL(value)
    if (
      origin.protocol === 'https:' &&
      !isPegolottiWebLoopback(origin.hostname) &&
      (value === origin.origin || value === `${origin.origin}/`)
    ) {
      const endpoint = new URL(PEGOLOTTI_WEB_RPC_PATH, origin)
      endpoint.protocol = 'wss:'
      return endpoint
    }
  } catch {
    return null
  }
  return null
}

export async function getPegolottiWebPairingAvailability(): Promise<PegolottiWebPairingAvailability> {
  const bundledRoot = await getBundledWebClientRoot()
  const url = state.runtimeRpc?.getWebSocketEndpoint()
  if (!url || !bundledRoot || !state.activeOrcaProfile || !state.runtimeRpc?.getDeviceRegistry()) {
    return { local: false, otherDevice: false }
  }
  return {
    local: pegolottiWebLocalEndpoint(url) !== null,
    otherDevice: pegolottiWebHttpsEndpoint() !== null
  }
}

export async function createPegolottiWebPairing(
  target: unknown = 'local'
): Promise<PegolottiWebPairing> {
  if (target !== 'local' && target !== 'other-device') {
    throw new Error('Destination de jumelage inconnue.')
  }
  const bundledRoot = await getBundledWebClientRoot()
  const runtime = state.runtimeRpc
  const profileId = state.activeOrcaProfile?.profile.id
  const registry = runtime?.getDeviceRegistry()
  const publicKeyB64 = runtime?.getE2EEPublicKey()
  const url = runtime?.getWebSocketEndpoint()
  if (!url || !bundledRoot || !runtime || !profileId || !registry || !publicKeyB64) {
    throw new Error('Le jumelage web est indisponible sur ce poste.')
  }
  const endpoint = target === 'local' ? pegolottiWebLocalEndpoint(url) : pegolottiWebHttpsEndpoint()
  if (!endpoint) {
    throw new Error('La destination de jumelage est indisponible.')
  }
  for (const device of registry.listDevices()) {
    if (device.pegolottiWebProfileId === profileId && device.lastSeenAt === 0) {
      await runtime.revokeMobileDevice(device.deviceId)
    }
  }
  if (state.runtimeRpc !== runtime || state.activeOrcaProfile?.profile.id !== profileId) {
    throw new Error('Le profil Pegolotti a changé pendant le jumelage.')
  }
  const device = registry.addDevice('Navigateur · Pegolotti', 'mobile', 'this-computer', [], {
    offerTtlMs: PEGOLOTTI_WEB_OFFER_TTL_MS,
    pegolottiWebProfileId: profileId
  })
  const ticket = encodePairingOffer({
    v: PAIRING_OFFER_VERSION,
    endpoint: endpoint.href,
    deviceToken: device.token,
    publicKeyB64,
    pairedDeviceId: device.deviceId,
    scope: 'mobile'
  })
  const page = new URL(PEGOLOTTI_WEB_PATH, endpoint)
  page.protocol = endpoint.protocol === 'wss:' ? 'https:' : 'http:'
  page.hash = new URLSearchParams({ pairing: ticket }).toString()
  const qr = target === 'other-device' ? await encodeMobilePairingQr(page.href) : null
  return {
    url: page.href,
    qrDataUrl: qr?.ok ? qr.qrDataUrl : null,
    expiresAt: device.offerExpiresAt!
  }
}
