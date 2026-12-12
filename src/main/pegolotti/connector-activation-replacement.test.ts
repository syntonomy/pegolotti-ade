import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { pegolottiConnectorManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { PegolottiConnectorActivationStore } from './connector-activation-store'
import { connectorVersionReplacement } from './connector-version-replacement'

it('lets a newer request replace the active connector of its portal without archiving first', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-connector-new-version-'))
  try {
    const registry = new PegolottiConnectorActivationStore(root)
    const manifest = pegolottiConnectorManifestSchema.parse({
      version: 1,
      name: 'Grossiste',
      origin: 'https://grossiste.example.net',
      loginPath: '/login',
      routes: {
        account: '/account',
        catalogue: '/catalogue',
        invoices: '/invoices',
        invoicePdf: '/invoices/pdf',
        orders: '/orders',
        cart: '/cart',
        cartMutation: '/cart/update'
      },
      orderSource: 'portal'
    })
    const first = registry.complete(
      { taskId: 'task_111111111111', dispatchId: 'ctx_111111111111', commit: 'a'.repeat(40) },
      manifest
    )
    if (first.status !== 'activated') {
      throw new Error('First version was not activated')
    }
    const created: Record<string, string> = {
      task_000000000000: '2020-01-01 00:00:00',
      task_222222222222: '2999-01-01 00:00:00'
    }
    const db = { getTask: (id: string) => ({ created_at: created[id]! }) }
    const update = pegolottiConnectorManifestSchema.parse({
      ...manifest,
      routes: { ...manifest.routes, catalogue: '/boutique' }
    })
    expect(
      await connectorVersionReplacement(db, registry, 'task_000000000000', update)
    ).toBeUndefined()
    const replaced = await connectorVersionReplacement(db, registry, 'task_222222222222', update)
    expect(replaced).toBe('ctx_111111111111')

    expect(
      registry.complete(
        {
          taskId: 'task_222222222222',
          dispatchId: 'ctx_222222222222',
          commit: 'b'.repeat(40),
          replacesDispatchId: replaced
        },
        update
      )
    ).toMatchObject({ status: 'activated', commit: 'b'.repeat(40) })
    expect(registry.activeDelivery(first.supplierId)).toMatchObject({
      dispatchId: 'ctx_222222222222',
      manifest: { routes: { catalogue: '/boutique' } }
    })
    expect(registry.revisionForOrigin(manifest.origin)).toBe(1)
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
})
