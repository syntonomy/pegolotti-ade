import { closeSync, lstatSync, openSync, readSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runProcessSync } from '@orca/process-host'
import {
  prepareMasPackagePermissions,
  verifyMasPackagePermissions
} from './mas-package-permissions.mjs'

const MACHO_MAGICS = new Set([
  0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca
])

function ignoreMasDataFile(filePath) {
  if (!lstatSync(filePath).isFile()) {
    return false
  }
  const descriptor = openSync(filePath, 'r')
  const header = Buffer.alloc(4)
  try {
    return readSync(descriptor, header, 0, 4, 0) !== 4 || !MACHO_MAGICS.has(header.readUInt32BE())
  } finally {
    closeSync(descriptor)
  }
}

// serve-sim launches these with `simctl spawn`, whose DYLD_ROOT_PATH the hardened runtime drops (#40509).
const IOS_SIMULATOR_HELPER_PATHS = [
  '/node_modules/serve-sim/dist/simduo/serve-sim-duo-hid',
  '/node_modules/serve-sim/dist/simax/serve-sim-ax-settings'
]
const IOS_SIMULATOR_HELPER_ENTITLEMENTS = ['com.apple.security.cs.allow-dyld-environment-variables']

export function signMacApp(options, { sign, retry }) {
  const ignore =
    options.platform === 'mas'
      ? [
          ...(Array.isArray(options.ignore)
            ? options.ignore
            : options.ignore
              ? [options.ignore]
              : []),
          ignoreMasDataFile
        ]
      : options.ignore
  const optionsForFile =
    options.platform === 'darwin'
      ? (filePath, context) => {
          const fileOptions = options.optionsForFile?.(filePath, context)
          return IOS_SIMULATOR_HELPER_PATHS.some((helperPath) => filePath.endsWith(helperPath))
            ? { ...fileOptions, entitlements: IOS_SIMULATOR_HELPER_ENTITLEMENTS }
            : fileOptions
        }
      : options.optionsForFile
  // A custom signer bypasses electron-builder's retry wrapper.
  return retry(
    () =>
      sign({
        ...options,
        ...(options.platform === 'mas' ? { ignore } : {}),
        optionsForFile,
        batchCodesignCalls: true
      }),
    {
      retries: 3,
      interval: 5000,
      backoff: 5000
    }
  )
}

export default async function sign(options) {
  const { sign: signApplication } = await import('@electron/osx-sign')
  const builderRequire = createRequire(createRequire(import.meta.url).resolve('electron-builder'))
  const require = createRequire(builderRequire.resolve('app-builder-lib'))
  const { retry } = require('builder-util')
  const started = performance.now()
  if (options.platform === 'mas') {
    prepareMasPackagePermissions(options.app)
  }
  await signMacApp(options, { sign: signApplication, retry })
  if (options.platform === 'mas') {
    // The signer embeds the provisioning profile after afterPack, before productbuild.
    prepareMasPackagePermissions(options.app)
    verifyMasPackagePermissions(options.app)
    const result = runProcessSync({
      program: '/usr/bin/codesign',
      args: ['--verify', '--deep', '--strict', options.app],
      timeoutMs: 30000,
      maxOutputBytes: 8192
    })
    if (result.code !== 0 || result.signal || result.timedOut) {
      throw new Error('The Store application signature failed after preparing package permissions')
    }
  }
  console.log(
    `[mac-sign] batched signing completed in ${Math.round(performance.now() - started)}ms`
  )
}
