import { describe, expect, it } from 'vitest'
import { sendRequest } from './transport'

describe('local TCP runtime requests', () => {
  it.each([
    'tcp://192.0.2.1:6768',
    'tcp://localhost:6768',
    'tcp://127.0.0.1.example.com:6768',
    'tcp://127.1:6768',
    'tcp://2130706433:6768',
    'tcp://[::1]:6768',
    'tcp://secret@127.0.0.1:6768',
    'tcp://127.0.0.1:6768/',
    'tcp://127.0.0.1:6768?target=remote',
    'tcp://127.0.0.1:6768#remote',
    'tcp://127.0.0.1:6768\n',
    'tcp://127.0.0.1:06768',
    'tcp://127.0.0.1:0',
    'tcp://127.0.0.1:65536'
  ])('refuses an unsafe endpoint before sending a request: %s', async (endpoint) => {
    await expect(
      sendRequest(
        {
          runtimeId: 'local-runtime',
          pid: process.pid,
          startedAt: 1,
          authToken: 'private-local-token',
          transports: [{ kind: 'tcp-loopback', endpoint }]
        },
        'worktree.list',
        undefined,
        1000
      )
    ).rejects.toMatchObject({
      code: 'invalid_runtime_metadata',
      data: { effectsApplied: false, requestSent: false }
    })
  })
})
