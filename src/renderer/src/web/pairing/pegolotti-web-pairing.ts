import { z } from 'zod'
import { isPegolottiWebLoopback, PEGOLOTTI_WEB_RPC_PATH } from '../../../../shared/pegolotti-web'
import { createNonSecureContextUuid as createBrowserUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { PAIRING_INPUT_MAX_CHARACTERS } from '../../../../shared/remote-runtime/pairing/mobile-pairing-protocol-limits'
import { pairedRuntimeConnectionFromOffer } from '../../../../shared/remote-runtime/pairing/paired-runtime-connection'
import type { RuntimeRpcResponse } from '../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { WebRuntimeClient } from '../runtime/client/web-runtime-client'
import { readWebDeviceKeySupport } from '../runtime/security/web-device-key-support'
import {
  createIndexedDbWebDeviceKeyStore,
  createMemoryWebDeviceKeyStore,
  webDeviceKeyId
} from '../runtime/security/web-device-key-store'
import {
  createWebRuntimeCredentialSource,
  MIGRATED_DEVICE_TOKEN_PREFIX,
  type WebRuntimeCredentialSource
} from '../runtime/security/web-runtime-credential-source'
import { clearPairingInputFromAddressBar, parseWebPairingInput } from './web-pairing'

export const PEGOLOTTI_WEB_PAIRING_STORAGE_KEY = 'pegolotti.web.device.v1'

const SavedPairingSchema = z.object({
  id: z.uuid(),
  createdAt: z.number().int().positive(),
  endpoint: z.string().max(2048),
  publicKeyB64: z.string().max(128),
  deviceId: z.string().regex(/^[a-z0-9_-]{1,128}$/i)
})
const PegolottiWebAccessSchema = z.object({
  deviceScope: z.literal('mobile'),
  pegolottiWeb: z.literal(true)
})

export type PegolottiWebPairing = z.infer<typeof SavedPairingSchema>
export type PegolottiWebSession = {
  client: WebRuntimeClient
  pairing: PegolottiWebPairing
  remembered: boolean
}

export class PegolottiWebPairingError extends Error {}

export function isPegolottiWebSecure(): boolean {
  const { protocol, hostname } = window.location
  return (
    window.isSecureContext &&
    (protocol === 'https:' || (protocol === 'http:' && isPegolottiWebLoopback(hostname)))
  )
}

function isPegolottiWebEndpoint(value: string): boolean {
  try {
    const endpoint = new URL(value)
    return (
      isPegolottiWebSecure() &&
      endpoint.protocol === (window.location.protocol === 'https:' ? 'wss:' : 'ws:') &&
      endpoint.host === window.location.host &&
      endpoint.pathname === PEGOLOTTI_WEB_RPC_PATH &&
      !endpoint.username &&
      !endpoint.password &&
      !endpoint.hash &&
      !endpoint.search
    )
  } catch {
    return false
  }
}

export function takePegolottiWebPairingInput(): string {
  // The fragment is never part of the HTTP request. Drop it before any asynchronous work.
  const { hash } = window.location
  const pairing =
    hash.length <= PAIRING_INPUT_MAX_CHARACTERS
      ? (new URLSearchParams(hash.slice(1)).get('pairing') ?? '')
      : ''
  clearPairingInputFromAddressBar()
  return isPegolottiWebSecure() ? pairing : ''
}

export function readPegolottiWebPairing(): PegolottiWebPairing | null {
  if (!isPegolottiWebSecure()) {
    return null
  }
  try {
    const raw = window.localStorage.getItem(PEGOLOTTI_WEB_PAIRING_STORAGE_KEY)
    const parsed = raw ? SavedPairingSchema.safeParse(JSON.parse(raw)) : null
    return parsed?.success && isPegolottiWebEndpoint(parsed.data.endpoint) ? parsed.data : null
  } catch {
    return null
  }
}

export async function forgetPegolottiWebPairing(pairing: PegolottiWebPairing): Promise<void> {
  if (readPegolottiWebPairing()?.id === pairing.id) {
    window.localStorage.removeItem(PEGOLOTTI_WEB_PAIRING_STORAGE_KEY)
  }
  if (readWebDeviceKeySupport() === 'persistent') {
    await createIndexedDbWebDeviceKeyStore(window.indexedDB).remove(
      webDeviceKeyId(pairing.publicKeyB64, pairing.id)
    )
  }
}

function confirmPegolottiWebAccess(status: RuntimeRpcResponse<unknown>): boolean {
  return status.ok && PegolottiWebAccessSchema.safeParse(status.result).success
}

export async function connectPegolottiWeb(
  input: string | PegolottiWebPairing,
  signal: AbortSignal,
  onDeviceRevoked?: () => void
): Promise<PegolottiWebSession> {
  const support = readWebDeviceKeySupport()
  if (!isPegolottiWebSecure() || !support || support === 'token-insecure-origin') {
    throw new PegolottiWebPairingError(
      'Ouvrez le lien de jumelage dans un navigateur compatible sur cet ordinateur.'
    )
  }
  const offer = typeof input === 'string' ? parseWebPairingInput(input) : null
  if ((!offer && typeof input === 'string') || (offer && offer.scope !== 'mobile')) {
    throw new PegolottiWebPairingError(
      'Utilisez le code de jumelage Pegolotti Web affiché sur le bureau.'
    )
  }
  const pairing =
    typeof input === 'string'
      ? {
          id: createBrowserUuid(),
          createdAt: Date.now(),
          endpoint: offer?.endpoint ?? '',
          publicKeyB64: offer?.publicKeyB64 ?? ''
        }
      : input
  if (!isPegolottiWebEndpoint(pairing.endpoint)) {
    throw new PegolottiWebPairingError(
      'Le code de jumelage doit provenir du même lien sécurisé que cette page.'
    )
  }

  const persistent = support === 'persistent'
  const store = persistent
    ? createIndexedDbWebDeviceKeyStore(window.indexedDB)
    : createMemoryWebDeviceKeyStore()
  let deviceId = typeof input === 'string' ? undefined : input.deviceId
  const deviceToken = offer?.deviceToken ?? `${MIGRATED_DEVICE_TOKEN_PREFIX}${deviceId}`
  const source = createWebRuntimeCredentialSource({
    environment: {
      environmentId: pairing.id,
      pairingRevision: pairing.createdAt,
      hostPublicKeyB64: pairing.publicKeyB64,
      deviceToken,
      storage: persistent ? 'persisted' : 'session'
    },
    support,
    store,
    subtle: window.crypto.subtle,
    forgetStoredToken: (id) => {
      deviceId = id
    },
    forgetPairing: () => {
      try {
        if (readPegolottiWebPairing()?.id === pairing.id) {
          window.localStorage.removeItem(PEGOLOTTI_WEB_PAIRING_STORAGE_KEY)
        }
      } finally {
        onDeviceRevoked?.()
      }
    }
  })
  let rejectKey: (error: Error) => void = () => {}
  const keyRejected = new Promise<never>((_resolve, reject) => {
    rejectKey = reject
  })
  const refuseToken = () =>
    rejectKey(
      new PegolottiWebPairingError(
        'Le bureau n’a pas validé la clé de cet appareil. Générez un nouveau code Pegolotti Web.'
      )
    )
  const keyedSource: WebRuntimeCredentialSource = {
    ...source,
    authorizeMigration: confirmPegolottiWebAccess,
    async nextPlan(allowMigration) {
      const plan = await source.nextPlan(allowMigration)
      if (plan.kind === 'legacy-token') {
        refuseToken()
        throw new Error('Pegolotti Web requires a device key')
      }
      return plan
    },
    migrationUnavailable() {
      source.migrationUnavailable()
      refuseToken()
    }
  }
  const client = new WebRuntimeClient(
    pairedRuntimeConnectionFromOffer({ ...pairing, deviceToken }),
    {
      credential: keyedSource,
      allowKeyMigration: Boolean(offer)
    }
  )
  try {
    const status = await Promise.race([
      client.call('status.get', undefined, { signal, timeoutMs: 15_000 }),
      keyRejected
    ])
    if (!deviceId || !confirmPegolottiWebAccess(status)) {
      throw new PegolottiWebPairingError('Le bureau n’a pas autorisé ce jumelage Pegolotti Web.')
    }
    const verified = { ...pairing, deviceId }
    if (persistent) {
      window.localStorage.setItem(PEGOLOTTI_WEB_PAIRING_STORAGE_KEY, JSON.stringify(verified))
    }
    return { client, pairing: verified, remembered: persistent }
  } catch (error) {
    client.close()
    if (offer) {
      await store.remove(webDeviceKeyId(pairing.publicKeyB64, pairing.id)).catch(() => {})
    }
    throw error
  }
}
