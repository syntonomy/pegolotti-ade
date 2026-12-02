import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { readReleaseArtifacts } from './pegolotti-release-artifacts.mjs'

it('rejects a changed installer even when its size still matches the updater manifest', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pegolotti-updater-integrity-'))
  try {
    await writeFile(join(directory, 'release.exe'), 'release payload\n')
    await writeFile(
      join(directory, 'release.exe.blockmap'),
      gzipSync('{"version":"2","files":[{}]}')
    )
    await writeFile(
      join(directory, 'latest.yml'),
      `version: 1.4.266
files:
  - url: release.exe
    size: 16
    sha512: DP+S4y7D2dNzay3oc/Nu9/JUlQHaYsf1Vk92UhYoz0kPe//bfhEQ12Ndp8xyOVWlhvy7DnC3sLq5DEoypCR2pA==
path: release.exe
sha512: DP+S4y7D2dNzay3oc/Nu9/JUlQHaYsf1Vk92UhYoz0kPe//bfhEQ12Ndp8xyOVWlhvy7DnC3sLq5DEoypCR2pA==
`
    )
    await readReleaseArtifacts({ directory, version: '1.4.266' })
    await writeFile(join(directory, 'release.exe'), 'altered payload\n')
    await expect(readReleaseArtifacts({ directory, version: '1.4.266' })).rejects.toThrow(
      'SHA512 or size mismatch'
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('refuses to publish a directory containing only an unsigned pilot installer', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pegolotti-pilot-release-'))
  try {
    await writeFile(join(directory, 'pegolotti-ade-windows-setup.exe'), 'unsigned pilot')
    await expect(readReleaseArtifacts({ directory, version: '1.4.266' })).rejects.toThrow(
      'Unsigned pilot installers cannot be published'
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
