import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { verifyMacAppStoreNativeCompatibility } from './verify-mac-app-store-build.mjs'

function nativeHeader(cpu, platform, version) {
  const buffer = Buffer.alloc(56)
  const fields = [0xfeedfacf, cpu, 0, 2, 1, 24, 0, 0, 0x32, 24, platform, version, version, 0]
  fields.forEach((value, index) => buffer.writeUInt32LE(value, index * 4))
  return buffer
}

function universalHeader() {
  const buffer = Buffer.alloc(8248)
  const fields = [0xcafebabe, 2, 0x0100000c, 0, 4096, 56, 12, 0x01000007, 0, 8192, 56, 12]
  fields.forEach((value, index) => buffer.writeUInt32BE(value, index * 4))
  nativeHeader(0x0100000c, 1, 0x000e0000).copy(buffer, 4096)
  nativeHeader(0x01000007, 1, 0x000f0000).copy(buffer, 8192)
  return buffer
}

it.runIf(process.platform === 'darwin')(
  'checks every macOS slice before signing and reports simulator versions separately',
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'pegolotti-native-floor.noindex-'))
    try {
      await mkdir(join(directory, 'Contents'))
      const info = (minimum) =>
        `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>LSMinimumSystemVersion</key><string>${minimum}</string></dict></plist>`
      await writeFile(join(directory, 'Contents/Info.plist'), info('14.0'))
      await writeFile(join(directory, 'universal'), universalHeader())
      await writeFile(join(directory, 'simulator'), nativeHeader(0x0100000c, 7, 0x00630000))
      let failure
      try {
        verifyMacAppStoreNativeCompatibility({ appPath: directory })
      } catch (error) {
        failure = error
      }
      expect(failure?.message).toContain('universal requires 15.0 (MACOS)')
      expect(failure?.nativeCompatibility.maximumDependencyMinimumSystemVersion).toBe('15.0')
      await writeFile(join(directory, 'Contents/Info.plist'), info('15.0'))
      const result = verifyMacAppStoreNativeCompatibility({ appPath: directory })
      expect(result.maximumDependencyMinimumSystemVersion).toBe('15.0')
      expect(result.dependencies).toContainEqual({
        path: 'simulator',
        minimumSystemVersion: null,
        platforms: ['IOSSIMULATOR'],
        platformMinimumVersions: [{ platform: 'IOSSIMULATOR', minimumSystemVersion: '99.0' }]
      })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
)
