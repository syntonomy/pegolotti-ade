import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  verifyMasCodexModelCatalog,
  writeMasCodexModelCatalog
} from './mas-codex-model-catalog.cjs'

function withRuntime(run) {
  const directory = mkdtempSync(join(tmpdir(), 'pegolotti-codex-catalog.noindex-'))
  try {
    run(directory)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

it('rejects a changed catalog even when its bundled receipt is rehashed consistently', () => {
  withRuntime((directory) => {
    writeMasCodexModelCatalog(directory, '0.173.0')
    verifyMasCodexModelCatalog(directory, '0.173.0')
    const catalogPath = join(directory, 'pegolotti-model-catalog.json')
    const provenancePath = join(directory, 'pegolotti-model-catalog.provenance.json')
    const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'))
    catalog.models[0].apply_patch_tool_type = 'freeform'
    const forged = `${JSON.stringify(catalog, null, 2)}\n`
    const provenance = JSON.parse(readFileSync(provenancePath, 'utf8'))
    provenance.catalog.sha256 = createHash('sha256').update(forged).digest('hex')
    writeFileSync(catalogPath, forged)
    writeFileSync(provenancePath, `${JSON.stringify(provenance, null, 2)}\n`)

    expect(() => verifyMasCodexModelCatalog(directory, '0.173.0')).toThrow(
      /does not match its reviewed source/
    )
  })
})

it('refuses to stage the MAS projection into an installed upstream runtime cache', () => {
  withRuntime((directory) => {
    const receipt = join(directory, '.install-complete.json')
    writeFileSync(receipt, 'original upstream installation')

    expect(() => writeMasCodexModelCatalog(directory, '0.173.0')).toThrow(
      /upstream Codex runtime cache/
    )
    expect(readFileSync(receipt, 'utf8')).toBe('original upstream installation')
    expect(existsSync(join(directory, 'pegolotti-model-catalog.json'))).toBe(false)
  })
})
