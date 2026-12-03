import { chmodSync, lstatSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { sendRequest } from '../../../../../cli/runtime/connection/transport'
import { createRuntimeTransportMetadata } from '../../../../runtime/rpc/server/runtime-rpc-socket-metadata'
import { ensureDaemonSocketDir, resolveDaemonUnixSocketPath } from '../daemon-socket-endpoint-path'

vi.mock('../../../../../shared/mac-app-store', () => ({ isMacAppStoreBuild: true }))

describe.skipIf(process.platform !== 'darwin')('Mac App Store local socket', () => {
  it('serves the CLI inside native temporary storage and refuses shared endpoint directories', async () => {
    const temporary = mkdtempSync(join(tmpdir(), 'm-'))
    const sockets = new Set<Socket>()
    const server = createServer((socket) => {
      sockets.add(socket)
      socket.once('close', () => sockets.delete(socket))
      socket.once('data', (data) => {
        const request = JSON.parse(String(data).trim())
        socket.end(
          `${JSON.stringify({
            id: request.id,
            ok: true,
            result: { token: request.authToken, method: request.method },
            _meta: { runtimeId: 'mas-test' }
          })}\n`
        )
      })
    })
    vi.stubEnv('TMPDIR', temporary)
    try {
      const transport = createRuntimeTransportMetadata(
        join(temporary, 'x'.repeat(150)),
        12345,
        'darwin',
        'mas-test'
      )
      expect(transport.endpoint.startsWith(`${temporary}/`)).toBe(true)
      expect(Buffer.byteLength(transport.endpoint)).toBeLessThanOrEqual(103)
      ensureDaemonSocketDir(transport.endpoint)
      const runtimeDirectory = dirname(transport.endpoint)
      expect(lstatSync(runtimeDirectory).mode & 0o777).toBe(0o700)
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(transport.endpoint, resolve)
      })
      const metadata = {
        runtimeId: 'mas-test',
        pid: 12345,
        transports: [transport],
        authToken: 'mas-test-token',
        startedAt: 1
      }
      const response = await sendRequest(metadata, 'plugins.list', null, 1000)
      expect(response).toMatchObject({
        ok: true,
        result: { token: 'mas-test-token', method: 'plugins.list' }
      })
      chmodSync(runtimeDirectory, 0o777)
      await expect(sendRequest(metadata, 'plugins.list', null, 1000)).rejects.toMatchObject({
        code: 'runtime_unavailable',
        message: 'Orca runtime socket directory is not private to this user.'
      })
      expect(lstatSync(runtimeDirectory).mode & 0o777).toBe(0o777)
    } finally {
      for (const socket of sockets) {
        socket.destroy()
      }
      if (server.listening) {
        await new Promise<void>((resolve) => server.close(() => resolve()))
      }
      vi.unstubAllEnvs()
      rmSync(temporary, { recursive: true, force: true })
    }
  })

  it('refuses a relocated path that still exceeds the macOS Unix socket limit', () => {
    vi.stubEnv('TMPDIR', `/tmp/${'x'.repeat(104)}`)
    try {
      expect(() => resolveDaemonUnixSocketPath('/profile/'.repeat(20), 'runtime.sock')).toThrow(
        'The Mac App Store temporary directory cannot fit a local Unix socket path'
      )
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
