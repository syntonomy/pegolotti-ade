export const PEGOLOTTI_WEB_PATH = '/pegolotti'
export const PEGOLOTTI_WEB_RPC_PATH = '/pegolotti-rpc'
export const PEGOLOTTI_WEB_OFFER_TTL_MS = 10 * 60 * 1000

export function isPegolottiWebLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
}

export type PegolottiWebPairing = {
  url: string
  expiresAt: number
  qrDataUrl: string | null
}

export type PegolottiWebPairingTarget = 'local' | 'other-device'

export type PegolottiWebPairingAvailability = {
  local: boolean
  otherDevice: boolean
}

export type PegolottiWebDevice = {
  deviceId: string
  name: string
  pairedAt: number
  lastSeenAt: number
}
