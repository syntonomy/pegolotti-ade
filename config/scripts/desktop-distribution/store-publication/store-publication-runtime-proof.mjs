import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { CLI_RUNTIME_RESOURCES } = createRequire(import.meta.url)(
  '../../../pegolotti-distribution-build.cjs'
)

export async function assertPublicationHidden(application) {
  const windows = await application.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((window) => ({
      visible: window.isVisible(),
      focused: window.isFocused()
    }))
  )
  assert(windows.length && windows.every((window) => !window.visible && !window.focused))
}

export async function inspectPublicationRuntime(application, spec, ownership) {
  const runtime = await application.evaluate(
    ({ app }, { spec, ownership, runtimeResources }) => {
      const fs = process.getBuiltinModule('fs')
      const path = process.getBuiltinModule('path')
      const crypto = process.getBuiltinModule('crypto')
      if (fs.realpathSync(app.getPath('userData')) !== ownership.profilePath) {
        throw new Error(
          `The application is using an unowned profile: ${app.getPath('userData')} (expected ${ownership.profilePath})`
        )
      }
      if (process.env.ORCA_BACKGROUND_LAUNCH !== '1') {
        throw new Error('Background launch is required')
      }
      let mainEntry
      if (spec.runtimeKind === 'compiled-store-preview') {
        mainEntry = spec.mainEntry
        const metadata = JSON.parse(
          fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8')
        )
        if (
          path.resolve(app.getAppPath()) !== path.resolve(spec.previewPackageRoot) ||
          path.resolve(app.getAppPath(), metadata.main) !== path.resolve(mainEntry)
        ) {
          throw new Error('The preview did not start its verified Store entry')
        }
        const owner = JSON.parse(fs.readFileSync(spec.previewProof.ownerPath, 'utf8'))
        const packageHash = crypto
          .createHash('sha256')
          .update(fs.readFileSync(path.join(app.getAppPath(), 'package.json')))
          .digest('hex')
        if (
          owner.sourceCommit !== spec.sourceCommit ||
          owner.packageRoot !== spec.previewPackageRoot ||
          owner.packageSha256 !== packageHash ||
          packageHash !== spec.previewProof.packageSha256 ||
          JSON.stringify(owner.resourceFiles) !== JSON.stringify(spec.previewProof.resourceFiles)
        ) {
          throw new Error('The running preview package or its resource inventory changed')
        }
        for (const [file, hash] of Object.entries(spec.previewProof.resourceFiles)) {
          if (
            crypto
              .createHash('sha256')
              .update(fs.readFileSync(path.join(app.getAppPath(), file)))
              .digest('hex') !== hash
          ) {
            throw new Error('A running preview resource differs from its owned copy')
          }
        }
      } else {
        const metadata = JSON.parse(
          fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8')
        )
        mainEntry = path.resolve(app.getAppPath(), metadata.main)
      }
      const output = path.dirname(path.dirname(mainEntry))
      const proofs = {}
      for (const target of ['main', 'preload', 'renderer', 'cli', 'shared']) {
        const directory = path.join(output, target)
        const proof = JSON.parse(
          fs.readFileSync(path.join(directory, 'pegolotti-distribution-build.json'), 'utf8')
        )
        if (
          proof.schemaVersion !== 1 ||
          proof.target !== target ||
          proof.sourceCommit !== spec.sourceCommit ||
          proof.distribution !== spec.channel ||
          !Object.keys(proof.files).length
        ) {
          throw new Error('The running application has mixed or stale distribution proofs')
        }
        const javascriptFiles = (directory, prefix = '') =>
          fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
            const file = prefix ? `${prefix}/${entry.name}` : entry.name
            return entry.isDirectory()
              ? javascriptFiles(path.join(directory, entry.name), file)
              : /\.(?:c?js|mjs)$/.test(file)
                ? [file]
                : []
          })
        if (
          JSON.stringify(javascriptFiles(directory).sort()) !==
          JSON.stringify(Object.keys(proof.files).sort())
        ) {
          throw new Error('The running JavaScript inventory differs from its Store proof')
        }
        for (const [file, hash] of Object.entries(proof.files)) {
          if (
            file.split('/').some((part) => !part || part === '..' || part === '.') ||
            file.includes('\\') ||
            path.isAbsolute(file)
          ) {
            throw new Error('An unsafe distribution proof path was found')
          }
          const actual = crypto
            .createHash('sha256')
            .update(fs.readFileSync(path.join(directory, file)))
            .digest('hex')
          if (actual !== hash) {
            throw new Error('The running application differs from its distribution proof')
          }
        }
        if (target === 'cli') {
          if (
            !proof.resources ||
            JSON.stringify(Object.keys(proof.resources).sort()) !==
              JSON.stringify([...runtimeResources].sort())
          ) {
            throw new Error('The running CLI resource inventory differs from its Store proof')
          }
          for (const file of runtimeResources) {
            const hash = crypto
              .createHash('sha256')
              .update(fs.readFileSync(path.join(path.dirname(output), file)))
              .digest('hex')
            if (proof.resources[file] !== hash) {
              throw new Error('The running CLI resource differs from its Store proof')
            }
          }
        }
        proofs[target] = crypto.createHash('sha256').update(JSON.stringify(proof)).digest('hex')
      }
      return {
        version: app.getVersion(),
        packaged: app.isPackaged,
        mas: process.mas === true,
        windowsStore: process.windowsStore === true,
        architecture: process.arch,
        platform: process.platform,
        proofs
      }
    },
    { spec, ownership, runtimeResources: CLI_RUNTIME_RESOURCES }
  )
  assert.equal(runtime.architecture, spec.architecture)
  if (spec.runtimeKind !== 'compiled-store-preview') {
    assert.equal(runtime.packaged, true)
    assert.equal(runtime.version, spec.version)
  }
  if (spec.channel === 'mac-app-store') {
    assert.equal(runtime.mas, true)
  }
  if (spec.runtimeKind === 'packaged' && spec.channel === 'microsoft-store') {
    assert.equal(runtime.windowsStore, true)
  }
  await assertPublicationHidden(application)
  return runtime
}
