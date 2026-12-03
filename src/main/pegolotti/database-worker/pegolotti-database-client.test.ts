import { build } from 'esbuild'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Worker } from 'node:worker_threads'
import { expect, it } from 'vitest'
import { PegolottiDatabaseClient } from './pegolotti-database-client'
import { withPegolottiDatabaseAuthority } from './pegolotti-database-authority'

it('persists SQLite data in a real worker and refuses revoked queued or committing writes and returned reads', async () => {
  const scratch = resolve('.build/pegolotti-worker-tests.noindex')
  await mkdir(scratch, { recursive: true })
  const root = await mkdtemp(join(scratch, 'profile-'))
  const entry = join(root, 'pegolotti-database-worker-entry.cjs')
  await build({
    entryPoints: [resolve('src/main/pegolotti/database-worker/pegolotti-database-worker-entry.ts')],
    outfile: entry,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    packages: 'external',
    logLevel: 'silent'
  })
  let allowed = true
  let revokeOnResponse = false
  let revokeAtCommit = false
  const assertAccess = () => {
    if (!allowed) {
      throw new Error('Restaurant access revoked')
    }
  }
  const open = () =>
    new PegolottiDatabaseClient({ root }, undefined, () => {
      const worker = new Worker(entry)
      worker.on('message', (message: unknown) => {
        if (
          revokeAtCommit &&
          message &&
          typeof message === 'object' &&
          'phase' in message &&
          message.phase === 'commit'
        ) {
          revokeAtCommit = false
          allowed = false
        }
        if (revokeOnResponse && message && typeof message === 'object' && 'ok' in message) {
          revokeOnResponse = false
          allowed = false
        }
      })
      return worker
    })
  let client = open()
  try {
    await client.call('suppliers', 'metadata', [])
    const product = await client.call('restaurantStore', 'createProduct', [
      { name: 'Farine', unit: 'kg' }
    ])
    expect(product).toMatchObject({ name: 'Farine', unit: 'kg' })

    const review = await client.call('basketCarts', 'beginReviewToken', [])
    const scope = { profileId: 'restaurant', planId: 'basket-plan' }
    await client.call('basketCarts', 'issueReview', [
      review,
      scope,
      Date.parse('2100-01-01T00:00:00.000Z'),
      new Map([['metro', 'confirmed-cart']])
    ])
    await expect(
      client.call('basketCarts', 'consumeReview', [{ ...scope, confirmationId: review }])
    ).resolves.toEqual(new Map([['metro', 'confirmed-cart']]))
    await expect(
      client.call('basketCarts', 'consumeReview', [{ ...scope, confirmationId: review }])
    ).rejects.toThrow()

    const rejected = withPegolottiDatabaseAuthority(assertAccess, () =>
      client.call('restaurantStore', 'createProduct', [{ name: 'Écriture interdite', unit: 'kg' }])
    )
    allowed = false
    await expect(rejected).rejects.toThrow('Restaurant access revoked')
    allowed = true

    revokeAtCommit = true
    await expect(
      withPegolottiDatabaseAuthority(assertAccess, () =>
        client.call('restaurantStore', 'createProduct', [
          { name: 'Écriture annulée au commit', unit: 'kg' }
        ])
      )
    ).rejects.toThrow('Restaurant access revoked')
    allowed = true

    revokeOnResponse = true
    await expect(
      withPegolottiDatabaseAuthority(assertAccess, () =>
        client.call('restaurantStore', 'listProducts', [])
      )
    ).rejects.toThrow('Restaurant access revoked')
    allowed = true

    client.dispose()
    client = open()
    await expect(client.call('restaurantStore', 'listProducts', [])).resolves.toEqual([
      expect.objectContaining({ name: 'Farine', unit: 'kg' })
    ])
  } finally {
    client.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
