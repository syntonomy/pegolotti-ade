import { afterEach, expect, it, vi } from 'vitest'
import type * as DaemonSpawnerModule from '../../../launch/daemon-spawner'

vi.mock('../../../launch/daemon-spawner', async (importOriginal) => ({
  ...(await importOriginal<typeof DaemonSpawnerModule>()),
  DaemonSpawner: class {
    constructor() {
      throw new Error('Persistent service startup is not available in the Store sandbox')
    }
  }
}))

import { initDaemonPtyProvider } from '../daemon-provider-init'
import { getDaemonProvider } from '../daemon-provider-state'

const originalMas = Object.getOwnPropertyDescriptor(process, 'mas')
afterEach(() => {
  if (originalMas) {
    Object.defineProperty(process, 'mas', originalMas)
  } else {
    Reflect.deleteProperty(process, 'mas')
  }
})

it('keeps app-bound terminals available without starting a persistent Store service', async () => {
  Object.defineProperty(process, 'mas', { configurable: true, value: true })
  await expect(initDaemonPtyProvider()).resolves.toBeUndefined()
  expect(getDaemonProvider()).toBeNull()
})
