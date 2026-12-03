import { join } from 'node:path'
import {
  bundledRuntimeDirectory,
  readBundledRuntimeRelease
} from '../../node-runtime/bundled-runtime-release'
import { requireRuntimeAnswersVersion } from '../../node-runtime/managed-runtime-version-check'
import type { ManagedRuntime } from '../../node-runtime/managed-runtime-release'
import {
  CODEX_MINIMUM_SUPPORTED_VERSION,
  parseCodexCliVersion
} from '../../../shared/agent-launch/startup/codex-cli-installation'
import { compareAppVersions } from '../../../shared/app-lifecycle/identity/app-version'

export function codexPackageExecutables(platform: NodeJS.Platform = process.platform): string[] {
  const exe = platform === 'win32' ? '.exe' : ''
  const required = [`bin/codex${exe}`, `bin/codex-code-mode-host${exe}`, `codex-path/rg${exe}`]
  if (platform === 'linux') {
    required.push('codex-resources/bwrap')
  }
  if (platform === 'win32') {
    required.push(
      'codex-resources/codex-command-runner.exe',
      'codex-resources/codex-windows-sandbox-setup.exe'
    )
  }
  return required
}

export function codexManagedExecutable(folder: string): string {
  return join(folder, 'bin', process.platform === 'win32' ? 'codex.exe' : 'codex')
}

export function bundledCodexExecutable(resourcesDirectory = process.resourcesPath): string {
  return codexManagedExecutable(bundledRuntimeDirectory('codex-runtime', resourcesDirectory))
}

export async function readBundledCodexRelease(resourcesDirectory = process.resourcesPath) {
  const release = await readBundledRuntimeRelease({
    label: 'Codex',
    directory: 'codex-runtime',
    executables: codexPackageExecutables('darwin'),
    resourcesDirectory
  })
  if (compareAppVersions(release.version, CODEX_MINIMUM_SUPPORTED_VERSION) < 0) {
    throw new Error(
      `The bundled Codex requires version ${CODEX_MINIMUM_SUPPORTED_VERSION} or newer.`
    )
  }
  return release
}

export const CODEX_BUNDLED_RUNTIME: NonNullable<ManagedRuntime['bundled']> = {
  resolve: readBundledCodexRelease,
  validate: (release, signal) =>
    requireRuntimeAnswersVersion(
      codexManagedExecutable(release.folder),
      'Codex',
      release.version,
      (answered) => parseCodexCliVersion(answered) === release.version,
      signal
    )
}
