import { describe, expect, it } from 'vitest'
import { handOverSupplierArrival, type SupplierArrivalStep } from './supplier-arrival-handover'

const scope = { profileId: 'profile-1', supplierId: 'connector-0123456789abcdef' }

function arrival(accountKey: string | null, failOn?: SupplierArrivalStep) {
  const calls: { step: SupplierArrivalStep; requestId: string }[] = []
  return {
    calls,
    ports: {
      readArrival: async () => (accountKey ? { accountKey } : null),
      handOver: async (step: SupplierArrivalStep, requestId: string) => {
        calls.push({ step, requestId })
        if (step === failOn) {
          throw new Error('agent unavailable')
        }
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

  it('retries the same handover after an agent was unavailable', async () => {
    const handled = new Set<string>()
    const failed = arrival('account-a', 'invoices')
    await expect(handOverSupplierArrival(handled, scope, failed.ports)).rejects.toThrow(
      'agent unavailable'
    )
    const retried = arrival('account-a')
    expect(await handOverSupplierArrival(handled, scope, retried.ports)).toBe(true)
    expect(retried.calls.map(({ requestId }) => requestId)).toEqual(
      failed.calls.map(({ requestId }) => requestId)
    )
  })
})
