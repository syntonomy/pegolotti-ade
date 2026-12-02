import type { DeviceEntry } from './device-entry'
import type { RpcCallerScope } from '../../callers/rpc-caller-scope'
import type { RuntimeRpcResponse } from '../../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { createHash } from 'node:crypto'

/** Socket revoke/close uses deviceId; per-client drivers, dictation and file grants use clientId. */
export type DevicePrincipal = {
  deviceId: string
  scope: DeviceEntry['scope']
  // Shipped phones use bearer tokens in terminal client.id; keyed rows use device ids.
  clientId: string
  callerFingerprint: string
  credentialRevision: number
}

export function devicePrincipalOf(device: DeviceEntry): DevicePrincipal {
  return {
    deviceId: device.deviceId,
    scope: device.scope,
    clientId: device.token ?? device.deviceId,
    callerFingerprint:
      device.callerFingerprint ??
      fingerprintAuthenticatedPairingCredential(device.token ?? `device:${device.deviceId}`),
    credentialRevision: device.credentialRevision ?? 0
  }
}

export function callerScopeOf(device: DeviceEntry): RpcCallerScope {
  return device.scope === 'mobile'
    ? {
        kind: 'mobile',
        delegated: device.parentDeviceId !== undefined,
        ...(device.pegolottiWebProfileId && {
          pegolottiWeb: true as const,
          pegolottiWebProfileId: device.pegolottiWebProfileId
        })
      }
    : { kind: 'runtime-paired', grants: device.grants ?? [] }
}

export function fingerprintAuthenticatedPairingCredential(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

// Stamp proven scope at the transport boundary for clients that paired with older offers.
export function injectDeviceScope(
  response: string,
  scope: DeviceEntry['scope'],
  pegolottiWeb: boolean
): string {
  try {
    const parsed = JSON.parse(response) as RuntimeRpcResponse<unknown>
    if (!parsed.ok || typeof parsed.result !== 'object' || parsed.result === null) {
      return response
    }
    Object.assign(parsed.result, {
      deviceScope: scope,
      ...(pegolottiWeb ? { pegolottiWeb: true } : {})
    })
    return JSON.stringify(parsed)
  } catch {
    return response
  }
}
