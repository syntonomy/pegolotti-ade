import fs from 'node:fs'
import { mkdtemp, mkdir, writeFile, readFile, realpath, rm } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { publicationSandboxFiles } from './store-publication-sandbox-files.mjs'

const rename = fs.renameSync

function member(name, content) {
  const bytes = Buffer.from(content)
  return {
    name,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    base64: bytes.toString('base64')
  }
}

it('restores business data and retains staged documents when supplier receipt promotion fails', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pegolotti-publication-rollback-')))
  const sourceCommit = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  const operate = (profile, operation, input = {}) =>
    publicationSandboxFiles(
      { app: { getPath: () => profile } },
      { root, sourceCommit, operation, ...input }
    )
  try {
    const owner = operate(root, 'own', { locale: 'fr-FR', nonce: randomUUID() })
    operate(owner.profilePath, 'write-seed', { owner, seed: { profileId: 'restaurant-fixture' } })
    const business = join(owner.profilePath, 'profiles/restaurant-fixture/pegolotti-ade')
    await mkdir(business, { recursive: true })
    await writeFile(join(business, 'business.json'), 'original fictional business data')
    const snapshot = operate(root, 'snapshot', { owner })
    const transferNonce = randomUUID()
    const receipt = join(owner.profilePath, 'publication-supplier-seed.json')
    const failure = new Error('injected receipt promotion failure')
    const intercepted = vi.spyOn(fs, 'renameSync').mockImplementation((source, destination) => {
      if (destination === receipt) {
        throw failure
      }
      rename(source, destination)
    })
    try {
      expect(() =>
        operate(root, 'install', {
          owner,
          previous: snapshot.files,
          transferNonce,
          files: [
            member('business/business.json', 'seeded fictional business data'),
            member('documents/invoice.pdf', 'fictional invoice bytes'),
            member('supplier-report.json', '{"fictitiousData":true}')
          ]
        })
      ).toThrow(failure)
    } finally {
      intercepted.mockRestore()
    }
    expect(await readFile(join(business, 'business.json'), 'utf8')).toBe(
      'original fictional business data'
    )
    await expect(readFile(receipt)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(
      readFile(join(owner.profilePath, 'publication-documents.noindex/invoice.pdf'))
    ).rejects.toMatchObject({ code: 'ENOENT' })
    const stage = join(owner.profilePath, `.supplier-transfer-${transferNonce}.noindex`)
    expect(await readFile(join(stage, 'business/business.json'), 'utf8')).toBe(
      'seeded fictional business data'
    )
    expect(await readFile(join(stage, 'documents/invoice.pdf'), 'utf8')).toBe(
      'fictional invoice bytes'
    )
    expect(await readFile(join(stage, 'supplier-report.json'), 'utf8')).toBe(
      '{"fictitiousData":true}'
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
