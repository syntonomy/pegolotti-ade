import { join } from 'node:path'
import { NODE_RUNTIME_PIN } from '../../shared/node-runtime/node-runtime-pin'
import { readBundledRuntimeRelease } from './bundled-runtime-release'
import { requireRuntimeAnswersVersion } from './managed-runtime-version-check'

export function readBundledNodeRuntime(resourcesDirectory = process.resourcesPath) {
  return readBundledRuntimeRelease({
    label: 'Node',
    directory: 'node-runtime',
    executables: ['bin/node'],
    expectedVersion: NODE_RUNTIME_PIN.version,
    resourcesDirectory
  })
}

let validation: { executable: string; read: Promise<void> } | null = null

export async function resolveBundledNodeRuntime(signal?: AbortSignal): Promise<string> {
  const release = await readBundledNodeRuntime()
  const executable = join(release.folder, 'bin/node')
  if (validation?.executable !== executable) {
    const read = requireRuntimeAnswersVersion(
      executable,
      'Node',
      release.version,
      (answered) => answered === `v${release.version}`,
      AbortSignal.timeout(60_000)
    )
    validation = { executable, read }
    read.catch(() => {
      if (validation?.read === read) {
        validation = null
      }
    })
  }
  signal?.throwIfAborted()
  await validation.read
  signal?.throwIfAborted()
  return executable
}
