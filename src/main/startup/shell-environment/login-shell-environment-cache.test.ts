import { afterEach, expect, it, vi } from 'vitest'
import {
  resetLoginShellEnvironmentCacheForTests,
  resolveLoginShellEnvironment,
  captureLoginShellEnvironment
} from './login-shell-environment'

afterEach(resetLoginShellEnvironmentCacheForTests)

type Spawner = (shell: string, env: NodeJS.ProcessEnv) => Promise<NodeJS.ProcessEnv | null>

it('uses only the MAS process environment without probing login scripts or injected overrides', async () => {
  vi.stubGlobal('process', {
    ...process,
    mas: true,
    env: { ...process.env, PATH: '/mas/bin', MAS_SOURCE: 'process' }
  })
  const options = {
    shellOverride: '/bin/zsh',
    env: { PATH: '/external/bin', UNTRUSTED: 'override' },
    spawner: async () => {
      throw new Error('A login shell must not run in the Mac App Store edition')
    }
  }
  try {
    const capture = await captureLoginShellEnvironment(options)
    expect(capture).toMatchObject({
      status: 'fallback',
      env: { PATH: '/mas/bin', MAS_SOURCE: 'process' }
    })
    expect(capture.env).not.toHaveProperty('UNTRUSTED')
    await expect(resolveLoginShellEnvironment(options)).resolves.toMatchObject({
      PATH: '/mas/bin',
      MAS_SOURCE: 'process'
    })
  } finally {
    vi.unstubAllGlobals()
  }
})

it('answers a lookup only with a run that started no earlier, so a run predating an install never counts', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const predatesInstall = Promise.withResolvers<NodeJS.ProcessEnv | null>()
    const spawner = vi
      .fn<Spawner>()
      .mockResolvedValueOnce({ PATH: '/old' })
      .mockReturnValueOnce(predatesInstall.promise)
      .mockResolvedValueOnce({ PATH: '/installed' })
    const options = { shellOverride: '/bin/bash', env: { HOME: '/host' }, spawner }
    await resolveLoginShellEnvironment(options)
    // A background rerun that read the shell before the agent was installed is still going.
    vi.advanceTimersByTime(10_000)
    await resolveLoginShellEnvironment({ ...options, refreshAfterMs: 10_000 })
    expect(spawner).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(1)
    const askedAt = Date.now()
    const lookups = [
      resolveLoginShellEnvironment({ ...options, startedAfter: askedAt }),
      resolveLoginShellEnvironment({ ...options, startedAfter: askedAt })
    ]
    expect(spawner).toHaveBeenCalledTimes(3)
    await expect(Promise.all(lookups)).resolves.toEqual([
      { PATH: '/installed' },
      { PATH: '/installed' }
    ])
    predatesInstall.resolve({ PATH: '/old' })
    await new Promise((resolve) => setImmediate(resolve))
    await expect(resolveLoginShellEnvironment(options)).resolves.toEqual({ PATH: '/installed' })
  } finally {
    vi.useRealTimers()
  }
})
