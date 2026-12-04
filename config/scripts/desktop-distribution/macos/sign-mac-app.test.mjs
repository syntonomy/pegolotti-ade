import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { expect, it } from 'vitest'
import { signMacApp } from './sign-mac-app.mjs'

const helpers = [
  '/Applications/Pegolotti ADE.app/Contents/Resources/app.asar.unpacked/node_modules/serve-sim/dist/simduo/serve-sim-duo-hid',
  '/Applications/Pegolotti ADE.app/Contents/Resources/app.asar.unpacked/node_modules/serve-sim/dist/simax/serve-sim-ax-settings'
]

it.each(['mas', 'darwin'])(
  'signs %s code and bundles while skipping data and preserving the builder exclusion',
  async (platform) => {
    const directory = await mkdtemp(join(tmpdir(), 'pegolotti-signing.noindex-'))
    const ignored = join(directory, 'builder-ignored')
    const code = join(directory, 'executable.png')
    const image = join(directory, 'image.png')
    const mesh = join(directory, 'mesh.glb')
    const bundles = ['Main.app', 'Nested.framework', 'Service.xpc'].map((name) =>
      join(directory, name)
    )
    try {
      await writeFile(image, Buffer.from('89504e470d0a1a0a', 'hex'))
      await writeFile(mesh, Buffer.from('676c5446020000000c000000', 'hex'))
      await writeFile(
        code,
        Buffer.from('cffaedfe0c000001000000000200000000000000000000000000000000000000', 'hex')
      )
      for (const bundle of bundles) {
        await mkdir(bundle)
      }
      const candidates = [image, mesh, code, ...bundles, ignored]
      const signed = await signMacApp(
        { platform, app: bundles[0], ignore: (file) => file === ignored },
        {
          sign: async (options) =>
            candidates.filter((file) => ![options.ignore].flat().some((ignore) => ignore(file))),
          retry: (operation) => operation()
        }
      )
      expect(signed.map((file) => basename(file))).toEqual([
        'executable.png',
        'Main.app',
        'Nested.framework',
        'Service.xpc'
      ])
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
)

it.each(helpers)('preserves sandbox entitlements when signing MAS helper %s', async (filePath) => {
  const result = await signMacApp(
    {
      platform: 'mas',
      optionsForFile: () => ({
        entitlements: 'resources/build/entitlements.mas.inherit.plist',
        hardenedRuntime: false
      })
    },
    {
      sign: async (options) => options.optionsForFile(filePath, { platform: 'mas' }),
      retry: (operation) => operation()
    }
  )
  expect(result).toEqual({
    entitlements: 'resources/build/entitlements.mas.inherit.plist',
    hardenedRuntime: false
  })
})

it.each(helpers)(
  'preserves simulator launch entitlements in direct helper %s',
  async (filePath) => {
    const result = await signMacApp(
      {
        platform: 'darwin',
        optionsForFile: () => ({
          entitlements: 'resources/build/entitlements.mac.plist',
          hardenedRuntime: true
        })
      },
      {
        sign: async (options) => options.optionsForFile(filePath, { platform: 'darwin' }),
        retry: (operation) => operation()
      }
    )
    expect(result).toEqual({
      entitlements: ['com.apple.security.cs.allow-dyld-environment-variables'],
      hardenedRuntime: true
    })
  }
)
