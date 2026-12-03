import { expect, it, vi } from 'vitest'
import type * as ProcessHost from '@orca/process-host'
import { loadLocalPtyRuntimeSpawn } from './local-pty-runtime-spawn'
import { createPtySubprocess } from '../../daemon/pty-subprocess/pty-subprocess'
import { preflightPtySpawnHealth } from '../../daemon/pty-subprocess/spawn-preflight'
import { runtimeTerminalDegradation } from '../../runtime/terminal/launch/native-terminal-availability'
import { mapRuntimeError } from '../../runtime/rpc/responses/rpc-response'
import {
  prepareMacosTccLoginShell,
  probeMacosLoginSessionAlive
} from '../shell-launch/macos/tcc-login-shell'

vi.mock('@orca/process-host', async (importOriginal) => ({
  ...(await importOriginal<typeof ProcessHost>()),
  runProcess: async () => {
    throw new Error('Unavailable interactive terminals must not probe a login PTY')
  }
}))

vi.mock('../../../shared/mac-app-store', () => ({ isMacAppStoreBuild: true }))
vi.mock('node-pty', () => {
  throw new Error('Unavailable interactive terminals must not load node-pty')
})

it('refuses local and daemon terminal creation before loading the native PTY runtime', async () => {
  const refusal = await loadLocalPtyRuntimeSpawn().catch((error: unknown) => error)
  expect(mapRuntimeError('request', { runtimeId: 'mas-test' }, refusal)).toMatchObject({
    ok: false,
    error: { code: 'terminal_unavailable' }
  })
  await expect(
    createPtySubprocess({ sessionId: 'refused', cols: 80, rows: 24 })
  ).rejects.toMatchObject({ code: 'terminal_unavailable' })
  expect(preflightPtySpawnHealth()).toBe(false)
  await expect(prepareMacosTccLoginShell()).resolves.toBeNull()
  await expect(probeMacosLoginSessionAlive()).resolves.toBeNull()
})

it('reports the sandbox restriction through existing terminal degradation metadata', () => {
  expect(runtimeTerminalDegradation()).toMatchObject({
    code: 'terminal_unavailable',
    capability: 'terminal.pty.v1',
    reason: 'sandbox_restricted'
  })
})
