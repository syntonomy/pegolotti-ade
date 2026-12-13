import { expect, it } from 'vitest'
import type { ConnectorWorkflowRecord } from '../../shared/pegolotti-connector-workflow'
import {
  connectorWorkflowDigest,
  connectorWorkflowRole,
  connectorWorkflowStep,
  newConnectorWorkflow,
  refreshConnectorWorkflowPlan,
  updateConnectorWorkflowDraft
} from './connector-workflow-plan'
import { rebindConnectorWorkflowOwner } from './connector-workflow-owner-rebind'
import { connectorWorkflowFixtureState } from './connector-workflow-fixtures'
import { recoveryManifest as manifest } from './connector-cart-workflow-recovery.test-fixture'

const day = 24 * 60 * 60 * 1000
const cartWrittenAt = 1_000 * day
const restartedOwner = { dispatchId: 'ctx_222222222222', sessionId: 'after-restart', fence: 2 }

function verifiedDossier(): ConnectorWorkflowRecord {
  const record = newConnectorWorkflow('task_111111111111', manifest.origin, {
    dispatchId: 'ctx_111111111111',
    sessionId: 'before-restart',
    fence: 1
  })
  updateConnectorWorkflowDraft(record, manifest, JSON.stringify(manifest), [])
  for (const role of [
    'account',
    'catalogue',
    'orders',
    'cart',
    'cartChange',
    'orderConditions'
  ] as const) {
    const entry = connectorWorkflowRole(record, role)
    entry.fixtureHash = entry.implementationHash
    for (const step of entry.steps) {
      Object.assign(step, { state: 'verified', blockedBy: [], proofKind: 'native-read' })
    }
  }
  record.fixture = {
    manifestDigest: connectorWorkflowDigest(manifest),
    roleHashes: [],
    recipeProof: {
      source: 'fixture',
      session: 'verified',
      catalogue: ['references', 'prices', 'pagination'],
      invoices: { mode: 'manual', reason: 'Pas de PDF.' },
      orders: 'portal',
      cart: ['read', 'add', 'set-quantity', 'remove']
    }
  }
  record.portal = {
    manifestDigest: connectorWorkflowDigest(manifest),
    owner: record.owner,
    accountFingerprint: 'a'.repeat(64),
    cartRestored: true,
    verifiedAt: cartWrittenAt
  }
  refreshConnectorWorkflowPlan(record)
  expect(connectorWorkflowStep(record, 'recette-portail').state).toBe('verified')
  return record
}

it('keeps a restored cart proof across a restart for seven days without moving its date', () => {
  const record = verifiedDossier()
  rebindConnectorWorkflowOwner(record, restartedOwner, cartWrittenAt + 6 * day)
  expect(record.portal?.verifiedAt).toBe(cartWrittenAt)
  expect(connectorWorkflowStep(record, 'recette-portail').state).toBe('verified')
  const reused = connectorWorkflowFixtureState(
    record,
    connectorWorkflowDigest(manifest),
    undefined,
    [],
    cartWrittenAt + 6 * day
  )
  expect(reused.saved.cart).toMatchObject({ restored: true, verifiedAt: cartWrittenAt })
  expect(
    connectorWorkflowFixtureState(
      record,
      connectorWorkflowDigest(manifest),
      undefined,
      [],
      cartWrittenAt + 8 * day
    ).saved.cart
  ).toBeUndefined()
})

it('drops the proof after seven days, after a connector change or while a cart write is unsettled', () => {
  const kept = verifiedDossier()
  rebindConnectorWorkflowOwner(kept, restartedOwner, cartWrittenAt + day)
  expect(kept.portal?.verifiedAt).toBe(cartWrittenAt)
  const expired = verifiedDossier()
  rebindConnectorWorkflowOwner(expired, restartedOwner, cartWrittenAt + 8 * day)
  const changed = verifiedDossier()
  changed.draft!.manifest = JSON.stringify({ ...manifest, name: 'Autre version' })
  rebindConnectorWorkflowOwner(changed, restartedOwner, cartWrittenAt + day)
  const unsettled = verifiedDossier()
  unsettled.cartProbeStarted = true
  rebindConnectorWorkflowOwner(unsettled, restartedOwner, cartWrittenAt + day)
  for (const record of [expired, changed, unsettled]) {
    expect(record.portal).toBeUndefined()
    expect(connectorWorkflowStep(record, 'recette-portail').state).not.toBe('verified')
  }
})
