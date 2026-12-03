import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import {
  getAppEnvironment,
  setAppEnvironment
} from '../../../../../shared/app-lifecycle/app-environment'
import { getRelocatedDaemonHostAsync } from '../daemon-host-async-lookup'
import { materializeRelocatedDaemonHost } from '../daemon-host-relocation'
import { buildInstallFixture } from './daemon-host-relocation.test-fixture'

it('checks current source and mirror bytes asynchronously and keeps a verified host after source removal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'daemon-host-async-'))
  const install = join(root, 'app')
  const environment = getAppEnvironment()
  const descriptors = new Map(
    ['platform', 'execPath', 'resourcesPath'].map((key) => [
      key,
      Object.getOwnPropertyDescriptor(process, key)
    ])
  )
  try {
    buildInstallFixture(install)
    vi.stubEnv('LOCALAPPDATA', join(root, 'localAppData'))
    for (const [key, value] of Object.entries({
      platform: 'win32',
      execPath: join(install, 'Orca.exe'),
      resourcesPath: join(install, 'resources')
    })) {
      Object.defineProperty(process, key, { value, configurable: true, writable: true })
    }
    setAppEnvironment({
      getPath: () => join(root, 'userData'),
      getAppPath: () => join(install, 'resources', 'app.asar'),
      getVersion: () => '9.9.9',
      isPackaged: () => true,
      onWillQuit: () => {},
      exit: () => {},
      getAppMetrics: () => []
    })
    materializeRelocatedDaemonHost()
    const host = await getRelocatedDaemonHostAsync()
    if (!host) {
      throw new Error('The verified host was unavailable.')
    }
    expect(await readFile(host.entryPath, 'utf8')).toBe('entry')
    const chunk = join(install, 'resources', 'app.asar.unpacked', 'out', 'main', 'chunks', 'a.js')
    await writeFile(chunk, 'changed source')
    expect(await getRelocatedDaemonHostAsync()).toBeNull()
    await writeFile(chunk, 'chunk')
    const restored = await getRelocatedDaemonHostAsync()
    if (!restored) {
      throw new Error('The restored source was unavailable.')
    }
    await rm(install, { recursive: true, force: true })
    const retained = await getRelocatedDaemonHostAsync()
    if (!retained) {
      throw new Error('The verified mirror was unavailable after source removal.')
    }
    expect(await readFile(retained.entryPath, 'utf8')).toBe('entry')
    await writeFile(retained.entryPath, 'changed mirror')
    expect(await getRelocatedDaemonHostAsync()).toBeNull()
  } finally {
    for (const [key, descriptor] of descriptors) {
      if (descriptor) {
        Object.defineProperty(process, key, descriptor)
      } else {
        Reflect.deleteProperty(process, key)
      }
    }
    setAppEnvironment(environment)
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  }
})
