import '../dispatch/testing/unused-default-rpc-methods.test-fixture'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RuntimeClient } from '../../../../cli/runtime/client'
import type { PairingCreateOfferResult } from '../../../../shared/remote-runtime/pairing/pairing-create-offer-contract'
import { parsePairingCode } from '../../../../shared/remote-runtime/pairing/pairing'
import { OrcaRuntimeService } from '../../orca-runtime'
import { runWithActiveRpcCaller } from '../callers/active-call'
import { PAIRING_METHODS } from '../methods/pairing/pairing'
import { STATUS_METHODS } from '../methods/host-management/status'
import { noteCallerOpenedTerminal } from './pairing/paired-terminal-creators'
import { OrcaRuntimeRpcServer } from './runtime-rpc'
import {
  authenticateMobileWsSession,
  createEncryptedWsResponseReader,
  sendEncryptedWsRequest,
  waitForWsClose
} from './runtime-rpc-mobile-ws-test-harness'

describe('separate owner mobile invitations', () => {
  async function startServer() {
    const userDataPath = mkdtempSync(join(tmpdir(), 'orca-new-phone-'))
    const server = new OrcaRuntimeRpcServer({
      runtime: new OrcaRuntimeService(),
      methods: [...PAIRING_METHODS, ...STATUS_METHODS],
      userDataPath,
      enableWebSocket: true,
      wsPort: 0
    })
    await server.start()
    return {
      server,
      client: new RuntimeClient(userDataPath, 5000, null, null),
      async dispose() {
        await server.stop()
        rmSync(userDataPath, { recursive: true, force: true })
      }
    }
  }

  async function invite(client: RuntimeClient, callerTerminalHandle?: string) {
    const { result: offer } = await client.call<PairingCreateOfferResult>('pairing.createOffer', {
      scope: 'mobile',
      address: '127.0.0.1',
      newDevice: true,
      ...(callerTerminalHandle ? { callerTerminalHandle } : {})
    })
    if (!offer.available) {
      throw new Error(`Pairing unavailable: ${offer.reason}`)
    }
    return offer
  }

  it('authenticates two simultaneous invitations and revokes only the selected phone', async () => {
    const fixture = await startServer()
    try {
      const [a, b] = await Promise.all([invite(fixture.client), invite(fixture.client)])
      expect(a.deviceId).not.toBe(b.deviceId)
      const [phoneA, phoneB] = await Promise.all([
        authenticateMobileWsSession(a.pairingUrl),
        authenticateMobileWsSession(b.pairingUrl)
      ])
      const reader = createEncryptedWsResponseReader(phoneB)
      try {
        const closed = waitForWsClose(phoneA.ws)
        expect(await fixture.server.revokeMobileDevice(a.deviceId)).toBe(true)
        await closed
        expect(
          fixture.server
            .getDeviceRegistry()
            ?.validateToken(parsePairingCode(a.pairingUrl)!.deviceToken)
        ).toBeNull()
        sendEncryptedWsRequest(phoneB, {
          id: 'alive',
          method: 'status.get',
          params: { probe: true }
        })
        expect(await reader.next('alive')).toMatchObject({ ok: true })
        sendEncryptedWsRequest(phoneB, {
          id: 'cannot-invite',
          method: 'pairing.createOffer',
          params: { scope: 'mobile', newDevice: true, address: '127.0.0.1' }
        })
        expect(await reader.next('cannot-invite')).toMatchObject({ ok: false })
      } finally {
        reader.dispose()
        phoneA.ws.close()
        phoneB.ws.close()
      }
    } finally {
      await fixture.dispose()
    }
  })

  it('refuses excess pending invitations without evicting them and preserves creator revocation', async () => {
    const fixture = await startServer()
    try {
      const parent = fixture.server.createPairingOffer({ scope: 'runtime', address: '127.0.0.1' })
      if (!parent.available) {
        throw new Error('Parent pairing unavailable')
      }
      fixture.server.getDeviceRegistry()!.updateLastSeen(parent.deviceId)
      runWithActiveRpcCaller({ kind: 'paired-device', deviceId: parent.deviceId }, () =>
        noteCallerOpenedTerminal('new-phone-creator-terminal')
      )
      const owner = await invite(fixture.client)
      const child = await invite(fixture.client, 'new-phone-creator-terminal')
      for (let i = 0; i < 6; i += 1) {
        await invite(fixture.client)
      }
      expect(
        await fixture.client.call('pairing.createOffer', {
          scope: 'mobile',
          address: '127.0.0.1',
          newDevice: true
        })
      ).toMatchObject({ result: { available: false, reason: 'pending_pairing_limit' } })
      const registry = fixture.server.getDeviceRegistry()!
      expect(
        registry.validateToken(parsePairingCode(owner.pairingUrl)!.deviceToken)?.deviceId
      ).toBe(owner.deviceId)
      expect(
        registry.validateToken(parsePairingCode(child.pairingUrl)!.deviceToken)?.deviceId
      ).toBe(child.deviceId)
      expect(fixture.server.revokeRuntimeAccess(parent.deviceId)).toBe(true)
      expect(registry.validateToken(parsePairingCode(child.pairingUrl)!.deviceToken)).toBeNull()
      expect(
        registry.validateToken(parsePairingCode(owner.pairingUrl)!.deviceToken)?.deviceId
      ).toBe(owner.deviceId)
      await invite(fixture.client)
    } finally {
      await fixture.dispose()
    }
  })
})
