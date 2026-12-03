import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { materializeCachedNodeRuntime } from './pinned-runtime-materializer'

it.skipIf(process.platform === 'win32')(
  'uses the bundled Node without Electron resources globals',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-node-bundle-'))
    const resources = join(root, 'Contents', 'Resources')
    const folder = join(resources, 'node-runtime')
    try {
      await mkdir(join(folder, 'bin'), { recursive: true })
      await writeFile(
        join(folder, 'manifest.json'),
        JSON.stringify({
          schemaVersion: 1,
          version: '24.22.1',
          platform: 'darwin',
          arch: process.arch
        })
      )
      await writeFile(join(folder, 'bin/node'), "#!/bin/sh\nprintf 'v24.22.1\\n'\n", {
        mode: 0o755
      })
      vi.stubGlobal('process', {
        ...process,
        mas: true,
        resourcesPath: undefined,
        execPath: join(folder, 'bin/node')
      })
      const target = process.arch === 'arm64' ? 'darwin-arm64' : 'darwin-x64'

      await expect(
        materializeCachedNodeRuntime(target, join(resources, 'cache'), {})
      ).resolves.toBe(join(folder, 'bin/node'))
    } finally {
      vi.unstubAllGlobals()
      await rm(root, { recursive: true, force: true })
    }
  }
)
