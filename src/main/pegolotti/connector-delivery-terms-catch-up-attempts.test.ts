import { expect, it } from 'vitest'
import {
  connectorDeliveryTermsCatchUpAttempt,
  type ConnectorDeliveryTermsAttempt
} from './connector-delivery-terms-catch-up-attempts'

const endedAt = Date.parse('2026-12-01T10:00:00Z')
const hour = 60 * 60_000
const ended = (
  status: ConnectorDeliveryTermsAttempt['status'],
  result: string | null = null
): ConnectorDeliveryTermsAttempt => ({
  status,
  spec: 'Rattrapage automatique\nVersion d’ADE du rattrapage : 1.4.0',
  result,
  created_at: '2026-12-01 09:00:00',
  completed_at: '2026-12-01 10:00:00'
})

it('owes a first attempt, then retries an attempt that ended without terms at a capped cadence', () => {
  expect(connectorDeliveryTermsCatchUpAttempt([], '1.4.0', endedAt)).toBe(0)
  const failed = [ended('failed')]
  expect(connectorDeliveryTermsCatchUpAttempt(failed, '1.5.0', endedAt + 2 * hour)).toBeNull()
  expect(connectorDeliveryTermsCatchUpAttempt(failed, '1.4.0', endedAt + 3 * 24 * hour)).toBeNull()
  expect(connectorDeliveryTermsCatchUpAttempt(failed, '1.5.0', endedAt + 25 * hour)).toBe(1)
  expect(connectorDeliveryTermsCatchUpAttempt(failed, '1.4.0', endedAt + 7 * 24 * hour)).toBe(1)
  const silent = [ended('failed'), ended('completed', '{"body":"Pages illisibles."}')]
  expect(connectorDeliveryTermsCatchUpAttempt(silent, '1.4.0', endedAt + 8 * 24 * hour)).toBe(2)
})

it('stops for a delivery while an attempt runs or once the agent found none published', () => {
  const week = endedAt + 8 * 24 * hour
  const queued = { ...ended('ready'), completed_at: null }
  expect(connectorDeliveryTermsCatchUpAttempt([ended('failed'), queued], '1.4.0', week)).toBe(1)
  expect(
    connectorDeliveryTermsCatchUpAttempt([{ ...queued, status: 'dispatched' }], '1.4.0', week)
  ).toBeNull()
  expect(
    connectorDeliveryTermsCatchUpAttempt([{ ...queued, status: 'blocked' }], '1.4.0', week)
  ).toBeNull()
  const concluded = ended(
    'completed',
    '{"body":"Accueil et CGV lus.\\nADE_DELIVERY_TERMS=NONE_PUBLISHED"}'
  )
  expect(connectorDeliveryTermsCatchUpAttempt([concluded], '2.0.0', week)).toBeNull()
})
