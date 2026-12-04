import '../dispatch/testing/unused-default-rpc-methods.test-fixture'
import { createConnection, type Socket } from 'node:net'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { RuntimeClient } from '../../../../cli/runtime/client'
import { sendRequest } from '../../../../cli/runtime/connection/transport'
import { probeRuntimeListener } from '../../../../cli/runtime/connection/runtime-listener-probe'
import { parseRuntimeLoopbackEndpoint } from '../../../../shared/remote-runtime/bootstrap/runtime-loopback-endpoint'
import {
  getRuntimeMetadataPath,
  type RuntimeMetadata
} from '../../../../shared/remote-runtime/bootstrap/runtime-bootstrap'
import { OrcaRuntimeService } from '../../orca-runtime'
import { defineMethod, type RpcAnyMethodDeclaration } from '../core'
import { STATUS_METHODS } from '../methods/host-management/status'
import { readRuntimeMetadata } from './runtime-metadata'
import { OrcaRuntimeRpcServer } from './runtime-rpc'
import { LocalSocketTransport } from '../transports/local-socket-transport'

vi.mock('../../../../shared/mac-app-store', () => ({ isMacAppStoreBuild: true }))

async function fixture(methods: RpcAnyMethodDeclaration[] = []) {
  const directory = mkdtempSync(join(tmpdir(), 'mas-loopback-'))
  const temporary = join(directory, 'répertoire-temporaire-'.repeat(5))
  const userDataPath = join(directory, 'profil-餐厅-'.repeat(8))
  mkdirSync(temporary)
  mkdirSync(userDataPath)
  vi.stubEnv('TMPDIR', temporary)
  const server = new OrcaRuntimeRpcServer({
    runtime: new OrcaRuntimeService(),
    userDataPath,
    platform: 'darwin',
    enableWebSocket: true,
    wsPort: 0,
    methods: [...STATUS_METHODS, ...methods]
  })
  try {
    await server.start()
    const metadata = readRuntimeMetadata(userDataPath)
    if (!metadata) {
      throw new Error('The local listener did not publish metadata')
    }
    return { directory, userDataPath, server, metadata }
  } catch (error) {
    await server.stop()
    vi.unstubAllEnvs()
    rmSync(directory, { recursive: true, force: true })
    throw error
  }
}

function connection(metadata: Pick<RuntimeMetadata, 'transports'>): Socket {
  const endpoint = metadata.transports.find((transport) => transport.kind === 'tcp-loopback')
  const address = parseRuntimeLoopbackEndpoint(endpoint?.endpoint)
  if (!address) {
    throw new Error('No valid local TCP endpoint was published')
  }
  return createConnection(address)
}

function rawRequest(metadata: RuntimeMetadata, message: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const socket = connection(metadata)
    let pending = ''
    socket.setEncoding('utf8')
    socket.on('error', reject)
    socket.on('data', (data) => {
      pending += String(data)
      const newline = pending.indexOf('\n')
      if (newline !== -1) {
        socket.end()
        resolve(JSON.parse(pending.slice(0, newline)))
      }
    })
    socket.once('connect', () => socket.write(message))
  })
}

describe.skipIf(process.platform !== 'darwin')(
  'MAS local RPC with native temporary paths beyond sun_path',
  () => {
    it('serves the real CLI and paired listener while preserving token and source authorization', async () => {
      const effects = mkdtempSync(join(tmpdir(), 'mas-rpc-effect-'))
      const record = join(effects, 'result.txt')
      const writer = defineMethod({
        name: 'fixture.write',
        permission: 'workspace',
        params: null,
        handler: () => {
          writeFileSync(record, 'committed')
          return { saved: true }
        }
      })
      const test = await fixture([writer])
      try {
        expect(await probeRuntimeListener(test.metadata)).toBe('accepting')
        expect(test.metadata.transports).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ kind: 'tcp-loopback' }),
            expect.objectContaining({ kind: 'websocket' })
          ])
        )
        expect(lstatSync(getRuntimeMetadataPath(test.userDataPath)).mode & 0o777).toBe(0o600)
        const client = new RuntimeClient(test.userDataPath, 1000, null, null)
        expect(await client.call('status.get', { probe: true })).toMatchObject({ ok: true })
        expect(
          await rawRequest(
            test.metadata,
            `${JSON.stringify({
              id: 'large',
              authToken: test.metadata.authToken,
              method: 'status.get',
              params: { oversized: 'x'.repeat(1_048_576) }
            })}\n`
          )
        ).toMatchObject({ ok: false, error: { code: 'request_too_large' } })
        expect(
          await sendRequest(
            { ...test.metadata, authToken: 'wrong-token' },
            'fixture.write',
            null,
            1000
          )
        ).toMatchObject({ ok: false, error: { code: 'unauthorized' } })
        expect(existsSync(record)).toBe(false)
        expect(
          await sendRequest(test.metadata, 'fixture.write', null, 1000, undefined, {
            sourceId: 'another-profile',
            runtimeId: 'another-runtime'
          })
        ).toMatchObject({ ok: false, error: { code: 'runtime_source_mismatch' } })
        expect(existsSync(record)).toBe(false)
        expect(await sendRequest(test.metadata, 'fixture.write', null, 1000)).toMatchObject({
          ok: true
        })
        expect(readFileSync(record, 'utf8')).toBe('committed')
        await test.server.stop()
        expect(await probeRuntimeListener(test.metadata)).toBe('not-listening')
      } finally {
        await test.server.stop()
        vi.unstubAllEnvs()
        rmSync(test.directory, { recursive: true, force: true })
        rmSync(effects, { recursive: true, force: true })
      }
    })

    it('cancels the local transport handler when its TCP connection closes', async () => {
      const entered = Promise.withResolvers<void>()
      const disconnected = Promise.withResolvers<string>()
      const transport = new LocalSocketTransport({ kind: 'tcp-loopback' })
      transport.onMessage((_message, _reply, context) => {
        if (!context) {
          throw new Error('The local request has no cancellation context')
        }
        context.signal.addEventListener(
          'abort',
          () => disconnected.resolve('connection-cancelled'),
          { once: true }
        )
        entered.resolve()
      })
      await transport.start()
      let socket: Socket | undefined
      try {
        socket = connection({ transports: [transport.metadata] })
        socket.on('error', () => {})
        socket.once('connect', () => socket?.write('{"hold":true}\n'))
        await entered.promise
        socket.destroy()
        expect(await disconnected.promise).toBe('connection-cancelled')
      } finally {
        socket?.destroy()
        await transport.stop()
      }
    })
  }
)
