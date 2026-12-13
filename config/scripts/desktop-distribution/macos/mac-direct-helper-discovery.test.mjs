import { createRequire } from 'node:module'
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const { AppInfo, MacPackager } = require('app-builder-lib')
const { createMacApp } = require('app-builder-lib/out/electron/electronMac.js')
const { parsePlistFile, savePlistFile } = require('app-builder-lib/out/util/plist.js')

afterEach(() => vi.unstubAllEnvs())

it.skipIf(process.platform !== 'darwin')(
  'packages discoverable helpers while retaining the historical keychain name',
  async () => {
    vi.stubEnv('PEGOLOTTI_DISTRIBUTION', 'direct')
    const configPath = require.resolve('../../../electron-builder.config.cjs')
    delete require.cache[configPath]
    const config = require(configPath)
    const root = await mkdtemp(join(tmpdir(), 'pegolotti-direct-helpers.noindex-'))
    const helpers = [
      ['Electron Helper', 'Pegolotti ADE Helper', 'com.pegolotti.ade.direct.helper'],
      [
        'Electron Helper (Renderer)',
        'Pegolotti ADE Helper (Renderer)',
        'com.pegolotti.ade.direct.helper.Renderer'
      ],
      [
        'Electron Helper (GPU)',
        'Pegolotti ADE Helper (GPU)',
        'com.pegolotti.ade.direct.helper.GPU'
      ],
      [
        'Electron Helper (Plugin)',
        'Pegolotti ADE Helper (Plugin)',
        'com.pegolotti.ade.direct.helper.Plugin'
      ]
    ]
    try {
      const contents = join(root, 'Electron.app/Contents')
      await mkdir(join(contents, 'MacOS'), { recursive: true })
      await mkdir(join(contents, 'Resources'))
      await writeFile(join(contents, 'MacOS/Electron'), 'fixture executable')
      await savePlistFile(join(contents, 'Info.plist'), { CFBundleExecutable: 'Electron' })
      for (const [electronName] of helpers) {
        const helper = join(contents, 'Frameworks', `${electronName}.app`, 'Contents')
        await mkdir(join(helper, 'MacOS'), { recursive: true })
        await writeFile(join(helper, 'MacOS', electronName), 'fixture helper')
        await savePlistFile(join(helper, 'Info.plist'), { CFBundleExecutable: electronName })
      }
      const info = {
        config,
        metadata: { name: 'pegolotti-ade', version: '1.4.270', ...config.extraMetadata },
        framework: { distMacOsAppName: 'Electron.app' }
      }
      expect(info.metadata.productName).toBe('Pegolotti ADE')
      const appInfo = new AppInfo(info, undefined, config.mac)
      await createMacApp(
        {
          config,
          info,
          appInfo,
          platformSpecificBuildOptions: config.mac,
          fileAssociations: [],
          getIconPath: async () => null,
          applyCommonInfo: MacPackager.prototype.applyCommonInfo
        },
        root,
        null,
        false
      )
      const app = join(root, 'Pegolotti ADE Direct.app/Contents')
      const plist = await parsePlistFile(join(app, 'Info.plist'))
      expect(plist).toMatchObject({
        CFBundleName: 'Pegolotti ADE',
        CFBundleDisplayName: 'Pegolotti ADE Direct',
        CFBundleExecutable: 'Pegolotti ADE Direct',
        CFBundleIdentifier: 'com.pegolotti.ade.direct'
      })
      await access(join(app, 'MacOS/Pegolotti ADE Direct'))
      for (const [, helperName, identifier] of helpers) {
        const helper = join(app, 'Frameworks', `${helperName}.app`, 'Contents')
        expect(await parsePlistFile(join(helper, 'Info.plist'))).toMatchObject({
          CFBundleExecutable: helperName,
          CFBundleIdentifier: identifier
        })
        await access(join(helper, 'MacOS', helperName))
      }
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
)
