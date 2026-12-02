import { EventEmitter } from 'node:events'
import { dirname } from 'node:path'
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'
import { createBootstrapFatalExitBanner } from './bootstrap-fatal-exit-banner'

it('keeps early diagnostic EPIPE separate from fatal bootstrap failures', () => {
  const process = Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    env: { ORCA_BOOTSTRAP_FATAL_LOG: '/fixture/bootstrap.log' },
    pid: 42,
    exitCode: undefined
  })
  const diagnostics: string[] = []
  runInNewContext(createBootstrapFatalExitBanner(), {
    process,
    require(name: string) {
      if (name === 'node:path') {
        return { dirname }
      }
      if (name === 'node:fs') {
        return {
          mkdirSync() {},
          statSync: () => ({ size: 0 }),
          openSync: () => 8,
          writeSync: (descriptor: number, data: string) => {
            if (descriptor === 8) {
              diagnostics.push(data)
            }
          },
          closeSync() {}
        }
      }
      throw new Error(`Unexpected bootstrap dependency ${name}`)
    },
    setImmediate() {}
  })

  const epipe = Object.assign(new Error('write EPIPE'), {
    code: 'EPIPE',
    errno: -32,
    syscall: 'write'
  })
  process.stderr.emit('error', epipe)
  epipe.stack = 'Error: write EPIPE\n    at console.warn (node:internal/console/constructor:411:21)'
  process.emit('uncaughtException', epipe)
  expect(process.exitCode).toBeUndefined()
  expect(diagnostics.join('')).toContain('stream=stderr code=EPIPE errno=-32')

  process.emit('uncaughtException', new Error('failed to load main dependency'))
  expect(process.exitCode).toBe(1)
  expect(diagnostics.join('')).toContain('failed to load main dependency')
})
