import { chmodSync, lstatSync, readdirSync, realpathSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

export async function withMasPackagePermissions(packageApplication) {
  // productbuild copies its staging root's permissions into the installer payload.
  const previous = process.umask(0o022)
  try {
    return await packageApplication()
  } finally {
    process.umask(previous)
  }
}

function bundleEntries(appPath) {
  const app = resolve(appPath)
  if (!app.endsWith('.app') || lstatSync(app).isSymbolicLink() || !lstatSync(app).isDirectory()) {
    throw new Error('Store permissions require a regular application bundle')
  }
  const root = realpathSync(app)
  function visit(path) {
    const stat = lstatSync(path)
    if (stat.isSymbolicLink()) {
      const target = realpathSync(path)
      if (target !== root && !target.startsWith(`${root}${sep}`)) {
        throw new Error('An application link escapes its signed bundle')
      }
      return []
    }
    if (!stat.isFile() && !stat.isDirectory()) {
      throw new Error('The Store bundle contains a nonregular entry')
    }
    return [
      {
        path,
        mode: stat.mode & 0o7777,
        sharedInode: stat.isFile() && stat.nlink > 1,
        required: stat.isDirectory() || (stat.mode & 0o111) !== 0 ? 0o555 : 0o444
      },
      ...(stat.isDirectory()
        ? readdirSync(path)
            .sort()
            .flatMap((name) => visit(join(path, name)))
        : [])
    ]
  }
  return { app, entries: visit(app) }
}

export function prepareMasPackagePermissions(appPath) {
  const { entries } = bundleEntries(appPath)
  if (
    entries.some(({ mode, required, sharedInode }) => sharedInode && (mode & required) !== required)
  ) {
    throw new Error('Refusing to change permissions of a hardlinked Store file')
  }
  for (const { path, mode, required } of entries) {
    if ((mode & required) !== required) {
      chmodSync(path, mode | required)
    }
  }
}

export function verifyMasPackagePermissions(appPath) {
  const { app, entries } = bundleEntries(appPath)
  for (const { path, mode, required } of entries) {
    if ((mode & required) !== required) {
      throw new Error(
        `The Store bundle entry is not publicly readable: ${relative(app, path) || '.'}`
      )
    }
  }
}
