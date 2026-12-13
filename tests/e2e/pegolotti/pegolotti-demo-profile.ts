// Seed a stopped profile with one fictitious supplier, its orders, journal entries and store items.

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PegolottiLiveSupplierId } from '../../../src/shared/pegolotti'
import { DEFAULT_LOCAL_ORCA_PROFILE_ID } from '../../../src/shared/orca-profiles/orca-profiles'
import { UI_LANGUAGE_FRENCH } from '../../../src/shared/i18n/ui-language'
import { PegolottiConnectorActivationStore } from '../../../src/main/pegolotti/connector-activation-store'
import { easyCmdActivationVersion } from '../../../src/main/pegolotti/connector-easycmd-activation'
import { connectorManifestId } from '../../../src/main/pegolotti/connector-activation-record'
import { PegolottiLogStore } from '../../../src/main/pegolotti/pegolotti-logs'
import { SupplierStorage } from '../../../src/main/pegolotti/supplier-storage'
import { writeSupplierOrders } from '../../../src/main/pegolotti/supplier-orders'
import Database from '../../../src/main/sqlite/sync-database'

// An IANA-reserved host, unresolvable in the spec: no real supplier portal is ever reached.
const manifest = {
  version: 4,
  protocol: 'easycmd',
  name: 'Grossiste Démo',
  origin: 'https://grossiste-demo.example.com'
} as const

// The spec asserts French copy, so the profile pins it instead of following the host locale.
function pinFrenchInterface(userDataDir: string): void {
  const dataPath = join(userDataDir, 'orca-data.json')
  const data = JSON.parse(readFileSync(dataPath, 'utf8'))
  data.settings = { ...data.settings, uiLanguage: UI_LANGUAGE_FRENCH }
  writeFileSync(dataPath, `${JSON.stringify(data, null, 2)}\n`)
}

export function seedPegolottiDemoProfile(userDataDir: string): PegolottiLiveSupplierId {
  pinFrenchInterface(userDataDir)
  const root = join(userDataDir, 'profiles', DEFAULT_LOCAL_ORCA_PROFILE_ID, 'pegolotti-ade')
  const taskId = 'task_0d3e0d3e0d3e'
  new PegolottiConnectorActivationStore(root).complete(
    { taskId, dispatchId: `bundled:${taskId}`, commit: easyCmdActivationVersion(manifest) },
    manifest,
    {
      source: 'portal',
      protocol: 'easycmd',
      session: 'verified',
      catalogue: 'sample-verified',
      orderEntry: 'direct'
    }
  )
  const supplierId = connectorManifestId(manifest)
  const storage = new SupplierStorage(root, [
    { id: supplierId, name: manifest.name, description: 'Données de démonstration' }
  ])
  storage.restaurantStore.createProduct({ name: 'Farine T55', unit: 'kg' })
  storage.restaurantStore.createProduct({ name: 'Huile de tournesol', unit: 'l' })
  storage.beginRun(supplierId, 'run-demo-1', 'manual')
  storage.failRun(supplierId, 'run-demo-1', 'failed', 'Portail de démonstration injoignable.', null)
  const db = new Database(join(root, 'suppliers.sqlite3'))
  try {
    writeSupplierOrders(db, supplierId, [
      {
        id: 'demo-order-1',
        reference: 'CMD-DEMO-1',
        orderedOn: '2026-11-20',
        status: 'Livrée',
        totalCents: 4280,
        detailsStatus: 'available',
        lines: [],
        currency: 'EUR'
      }
    ])
  } finally {
    db.close()
  }
  const journal = new PegolottiLogStore(root, 'e2e')
  journal.report({ supplierId, operation: 'connection', code: 'login-required' })
  journal.report({ supplierId, operation: 'catalogue', code: 'temporary-unavailable' })
  return supplierId
}
