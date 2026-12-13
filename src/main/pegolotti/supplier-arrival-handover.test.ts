import { describe, expect, it } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { makeTestBot } from '../bots/bot.test-fixture'
import {
  PEGOLOTTI_ORDERS_TEMPLATE,
  PEGOLOTTI_INVOICES_TEMPLATE
} from '../../shared/bots/bot-template-catalog/pegolotti'
import {
  handOverSupplierArrival,
  readySupplierArrivalAgents,
  type SupplierArrivalStep
} from './supplier-arrival-handover'

const scope = { profileId: 'profile-1', supplierId: 'connector-0123456789abcdef' }

function arrival(
  accountKey: string | null,
  options: { notReady?: SupplierArrivalStep; failOn?: SupplierArrivalStep } = {}
) {
  const calls: { step: SupplierArrivalStep; requestId: string }[] = []
  const ledger = new Map<string, SupplierArrivalStep[]>()
  return {
    calls,
    ledger,
    ports: {
      readArrival: async () => (accountKey ? { accountKey } : null),
      handedSteps: async (key: string) => ledger.get(key) ?? [],
      recordStep: async (key: string, step: SupplierArrivalStep) => {
        ledger.set(key, [...(ledger.get(key) ?? []), step])
      },
      handOver: async (step: SupplierArrivalStep, requestId: string) => {
        calls.push({ step, requestId })
        if (step === options.failOn) {
          throw new Error('delegation refused')
        }
        return step !== options.notReady
      }
    }
  }
}

describe('handOverSupplierArrival', () => {
  it('waits for the first import before handing anything to the agents', async () => {
    const { calls, ports } = arrival(null)
    expect(await handOverSupplierArrival(new Set(), scope, ports)).toBe(false)
    expect(calls).toEqual([])
  })

  it('hands orders then invoices once per supplier account', async () => {
    const handled = new Set<string>()
    const first = arrival('account-a')
    expect(await handOverSupplierArrival(handled, scope, first.ports)).toBe(true)
    expect(first.calls.map(({ step }) => step)).toEqual(['orders', 'invoices'])
    expect(first.calls[0].requestId).toMatch(/^arrival-orders-[0-9a-f]{48}$/)

    const again = arrival('account-a')
    expect(await handOverSupplierArrival(handled, scope, again.ports)).toBe(false)
    expect(again.calls).toEqual([])

    const otherAccount = arrival('account-b')
    expect(await handOverSupplierArrival(handled, scope, otherAccount.ports)).toBe(true)
    expect(otherAccount.calls[0].requestId).not.toBe(first.calls[0].requestId)
  })

  it('does not hand a recorded arrival again after a restart', async () => {
    const first = arrival('account-a')
    await handOverSupplierArrival(new Set(), scope, first.ports)
    const restarted = arrival('account-a')
    for (const [key, steps] of first.ledger) {
      restarted.ledger.set(key, steps)
    }
    expect(await handOverSupplierArrival(new Set(), scope, restarted.ports)).toBe(true)
    expect(restarted.calls).toEqual([])
  })

  it('stops before invoices while the Invoices Agent is not ready, then resumes there', async () => {
    const handled = new Set<string>()
    const waiting = arrival('account-a', { notReady: 'invoices' })
    expect(await handOverSupplierArrival(handled, scope, waiting.ports)).toBe(false)
    expect(waiting.calls.map(({ step }) => step)).toEqual(['orders', 'invoices'])

    const resumed = arrival('account-a')
    for (const [key, steps] of waiting.ledger) {
      resumed.ledger.set(key, steps)
    }
    expect(await handOverSupplierArrival(handled, scope, resumed.ports)).toBe(true)
    expect(resumed.calls.map(({ step }) => step)).toEqual(['invoices'])
  })

  it('still hands invoices when the orders handover is refused, and retries orders later', async () => {
    const failed = arrival('account-a', { failOn: 'orders' })
    await expect(handOverSupplierArrival(new Set(), scope, failed.ports)).rejects.toThrow(
      'delegation refused'
    )
    expect(failed.calls.map(({ step }) => step)).toEqual(['orders', 'invoices'])
    expect([...failed.ledger.values()]).toEqual([['invoices']])
  })
})

describe('readySupplierArrivalAgents', () => {
  const supplierId = 'connector-0123456789abcdef'
  const bot = (id: string, fields: Partial<Bot>): Bot =>
    makeTestBot({ id, pegolottiConnectorReadAccess: { [supplierId]: true }, ...fields })
  const main = bot('main', { pegolottiManagedRole: 'main-assistant' })
  const orders = bot('orders', {
    templateId: PEGOLOTTI_ORDERS_TEMPLATE,
    pegolottiManagedRole: 'orders'
  })

  it('hands over only when both agents are active, past their first run and allowed to read', () => {
    expect(readySupplierArrivalAgents([main, orders], 'orders', supplierId)).toEqual({
      principal: main,
      recipient: orders
    })
    const unready: Bot[][] = [
      [main, { ...orders, paused: true }],
      [{ ...main, paused: true }, orders],
      [main, { ...orders, firstRun: true }],
      [{ ...main, firstRun: true }, orders]
    ]
    for (const bots of unready) {
      expect(readySupplierArrivalAgents(bots, 'orders', supplierId)).toBe(null)
    }
    const invoices = bot('invoices', {
      templateId: PEGOLOTTI_INVOICES_TEMPLATE,
      pegolottiManagedRole: 'invoices',
      agent: 'claude',
      pegolottiConnectorReadAccess: {}
    })
    expect(readySupplierArrivalAgents([main, invoices], 'invoices', supplierId)).toBe(null)
  })
})
