import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { CODEX_BUNDLED_RUNTIME, readBundledCodexRelease } from './codex-bundled-runtime'

const roots: string[] = []
afterEach(() =>
  Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
)

async function bundledCodex(answered = '0.173.0') {
  const resources = await mkdtemp(join(tmpdir(), 'orca-codex-bundle-'))
  roots.push(resources)
  const folder = join(resources, 'codex-runtime')
  await mkdir(join(folder, 'bin'), { recursive: true })
  await mkdir(join(folder, 'codex-path'))
  await writeFile(
    join(folder, 'manifest.json'),
    JSON.stringify({ schemaVersion: 1, version: '0.173.0', platform: 'darwin', arch: process.arch })
  )
  for (const executable of ['bin/codex', 'bin/codex-code-mode-host', 'codex-path/rg']) {
    await writeFile(join(folder, executable), `#!/bin/sh\nprintf 'codex-cli ${answered}\\n'\n`, {
      mode: 0o755
    })
  }
  return { resources, folder }
}

it.skipIf(process.platform === 'win32')(
  'resolves only the bundled Codex in MAS even when PATH has another copy',
  async () => {
    const { resources, folder } = await bundledCodex()
    const external = join(resources, 'external')
    await mkdir(external)
    await writeFile(join(external, 'codex'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    const { resolveCodexCommand } = await import('../../codex-cli/command')
    vi.stubGlobal('process', { ...process, mas: true, resourcesPath: resources })
    try {
      expect(resolveCodexCommand({ pathEnv: external })).toBe(join(folder, 'bin/codex'))
    } finally {
      vi.unstubAllGlobals()
    }
  }
)

it.skipIf(process.platform === 'win32')(
  'accepts a complete bundled Codex whose version answers its manifest',
  async () => {
    const { resources, folder } = await bundledCodex()
    const release = await readBundledCodexRelease(resources)

    expect(release).toEqual({ folder, version: '0.173.0', current: true })
    await CODEX_BUNDLED_RUNTIME.validate(release, AbortSignal.timeout(10_000))
  }
)

it.skipIf(process.platform === 'win32')(
  'rejects a bundled executable with a different actual version',
  async () => {
    const { resources } = await bundledCodex('0.172.0')

    await expect(
      CODEX_BUNDLED_RUNTIME.validate(
        await readBundledCodexRelease(resources),
        AbortSignal.timeout(10_000)
      )
    ).rejects.toMatchObject({ failure: { kind: 'version', expected: '0.173.0' } })
  }
)

it.skipIf(process.platform === 'win32')(
  'rejects a package with a missing Codex companion',
  async () => {
    const { resources, folder } = await bundledCodex()
    await rm(join(folder, 'bin/codex-code-mode-host'))

    await expect(readBundledCodexRelease(resources)).rejects.toMatchObject({
      cause: { code: 'ENOENT' }
    })
  }
)
