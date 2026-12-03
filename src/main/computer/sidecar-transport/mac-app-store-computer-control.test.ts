import { expect, it, vi } from 'vitest'
import {
  callComputerSidecarCapabilities,
  callComputerSidecarListApps,
  callComputerSidecarLaunchApp
} from './sidecar-client'

vi.mock('node:child_process', () => ({
  fork: () => {
    throw new Error('Unexpected native computer-control startup')
  }
}))

it('refuses native computer control in the Mac App Store edition', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(process, 'mas')
  Object.defineProperty(process, 'mas', { configurable: true, value: true })
  try {
    for (const result of [
      callComputerSidecarCapabilities(),
      callComputerSidecarListApps(),
      callComputerSidecarLaunchApp({ app: 'Finder' })
    ]) {
      await expect(result).rejects.toMatchObject({
        code: 'unsupported_capability',
        message: 'Control of other applications is unavailable in the Mac App Store edition.'
      })
    }
  } finally {
    if (descriptor) {
      Object.defineProperty(process, 'mas', descriptor)
    } else {
      Reflect.deleteProperty(process, 'mas')
    }
  }
})
