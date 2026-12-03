import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { createDistributionBuildProof } from '../../../build-plugins/distribution-build-proof.ts'

it('seals the final written chunk after output transforms rather than its earlier generation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pegolotti-proof.noindex-'))
  vi.stubEnv('PEGOLOTTI_DISTRIBUTION', 'mac-app-store')
  try {
    await writeFile(join(directory, 'entry.js'), 'console.log("final")\n')
    const hook = createDistributionBuildProof('renderer', 'test-commit').writeBundle
    if (!hook || typeof hook === 'function') {
      throw new Error('The proof must run after JavaScript output has been written')
    }
    await hook.handler(
      { dir: directory },
      { 'entry.js': { type: 'chunk', code: 'console.log("earlier")\n' } }
    )
    expect(
      JSON.parse(await readFile(join(directory, 'pegolotti-distribution-build.json'), 'utf8'))
    ).toEqual({
      schemaVersion: 1,
      target: 'renderer',
      sourceCommit: 'test-commit',
      distribution: 'mac-app-store',
      files: { 'entry.js': '1c37c03a719aa3011479a1b365aac414ab0a013b439b543524af3e50b06b5989' }
    })
  } finally {
    vi.unstubAllEnvs()
    await rm(directory, { recursive: true, force: true })
  }
})
