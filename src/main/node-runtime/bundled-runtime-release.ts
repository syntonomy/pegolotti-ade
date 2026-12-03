import { lstat, readFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import * as z from 'zod'
import type { InstalledRuntimeRelease } from './managed-runtime-release'

const manifestSchema = z.object({
  schemaVersion: z.literal(1),
  version: z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/),
  platform: z.literal('darwin'),
  arch: z.enum(['arm64', 'x64'])
})

function bundledResourcesDirectory(): string | undefined {
  if (process.resourcesPath) {
    return process.resourcesPath
  }
  const bin = dirname(process.execPath)
  const runtime = dirname(bin)
  const resources = dirname(runtime)
  return basename(bin) === 'bin' &&
    basename(runtime) === 'node-runtime' &&
    basename(resources) === 'Resources' &&
    basename(dirname(resources)) === 'Contents'
    ? resources
    : undefined
}

export function bundledRuntimeDirectory(
  directory: string,
  resourcesDirectory = bundledResourcesDirectory()
): string {
  if (!resourcesDirectory) {
    throw new Error('The application resources directory is unavailable.')
  }
  return join(resourcesDirectory, directory)
}

export async function readBundledRuntimeRelease({
  label,
  directory,
  executables,
  resourcesDirectory = bundledResourcesDirectory(),
  architecture = process.arch,
  expectedVersion
}: {
  label: string
  directory: string
  executables: readonly string[]
  resourcesDirectory?: string
  architecture?: string
  expectedVersion?: string
}): Promise<InstalledRuntimeRelease> {
  try {
    const folder = bundledRuntimeDirectory(directory, resourcesDirectory)
    const manifestPath = join(folder, 'manifest.json')
    const [folderFile, manifestFile] = await Promise.all([lstat(folder), lstat(manifestPath)])
    if (!folderFile.isDirectory() || !manifestFile.isFile() || manifestFile.size > 8192) {
      throw new Error('The bundled runtime manifest is not a regular file.')
    }
    const manifest = manifestSchema.parse(JSON.parse(await readFile(manifestPath, 'utf8')))
    if (
      manifest.arch !== architecture ||
      (expectedVersion && manifest.version !== expectedVersion)
    ) {
      throw new Error('The bundled runtime architecture or version differs from this application.')
    }
    for (const executable of executables) {
      const segments = executable.split('/')
      if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
        throw new Error('The bundled executable path is invalid.')
      }
      for (let index = 1; index < segments.length; index++) {
        if (!(await lstat(join(folder, ...segments.slice(0, index)))).isDirectory()) {
          throw new Error('A bundled executable directory is missing or symbolic.')
        }
      }
      const file = await lstat(join(folder, ...segments))
      if (!file.isFile() || file.size === 0 || (file.mode & 0o111) === 0) {
        throw new Error(`The bundled executable ${executable} is missing or not executable.`)
      }
    }
    return { folder, version: manifest.version, current: true }
  } catch (error) {
    throw new Error(
      `${label} bundled with this Mac App Store edition is missing or invalid. Reinstall or update the app through the Mac App Store.`,
      { cause: error }
    )
  }
}
