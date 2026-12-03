import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { build } from 'esbuild'

async function main() {
  if (process.argv.length === 3 && process.argv[2] === '--help') {
    console.log(
      'After seed-only has closed the app: node seed-supplier-publication.mjs --closed-profile=/absolute/fr-FR.noindex'
    )
    return
  }
  assert(process.argv.length === 3 && process.argv[2].startsWith('--closed-profile='))
  const profile = resolve(process.argv[2].slice('--closed-profile='.length))
  assert(profile.endsWith('.noindex'))
  const owner = JSON.parse(
    await readFile(join(profile, '.pegolotti-publication-owner.json'), 'utf8')
  )
  assert.equal(owner.kind, 'pegolotti-store-publication')
  assert.equal(owner.fictitiousData, true)
  const runtimeRoot = fileURLToPath(
    new URL('../../../../.build/pegolotti-store-publication.noindex/', import.meta.url)
  )
  await mkdir(runtimeRoot, { recursive: true, mode: 0o700 })
  const directory = await mkdtemp(join(runtimeRoot, 'supplier-seed-runtime-'))
  try {
    const output = join(directory, 'publication-supplier-seed.cjs')
    const bundled = await build({
      entryPoints: [fileURLToPath(new URL('./publication-supplier-seed.ts', import.meta.url))],
      platform: 'node',
      target: 'node24',
      format: 'cjs',
      bundle: true,
      packages: 'external',
      write: false,
      logLevel: 'silent'
    })
    await writeFile(output, bundled.outputFiles[0].contents, { mode: 0o600 })
    const { seedPublicationSupplier } = createRequire(import.meta.url)(output)
    const report = await seedPublicationSupplier(profile)
    console.log(
      JSON.stringify({
        supplierId: report.supplierId,
        analysisStatus: report.analysisStatus,
        invoice: report.invoice.number,
        catalogueReferences: report.catalogue.length,
        catalogueProgress: report.catalogueProgress,
        connectionEstablished: false,
        reportPath: join(profile, 'publication-supplier-seed.json')
      })
    )
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}

await main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
