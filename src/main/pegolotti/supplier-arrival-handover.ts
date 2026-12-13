import { createHash } from 'node:crypto'
import type { Bot } from '../../shared/bot-types'
import { isPegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import {
  findPegolottiDocumentAssistant,
  hasNativeSupplierReadAccess,
  hasPegolottiSupplierReadAccess,
  isPegolottiDocumentAssistant
} from '../../shared/bots/pegolotti-supplier-access'

export type SupplierArrivalStep = 'orders' | 'invoices'

export type SupplierArrivalPorts = {
  /** The verified account once the connector's first import is complete, otherwise null. */
  readArrival: () => Promise<{ accountKey: string } | null>
  /** Steps already handed over for this arrival, persisted across restarts. */
  handedSteps: (key: string) => Promise<readonly SupplierArrivalStep[]>
  recordStep: (key: string, step: SupplierArrivalStep) => Promise<void>
  /** False when the agents are not ready yet; nothing was started or dispatched. */
  handOver: (step: SupplierArrivalStep, requestId: string) => Promise<boolean>
}

// Orders before invoices: invoices rebuild orders the portal history misses. A step its agent
// cannot take yet (busy, paused) does not hold back the other one.
const steps: readonly SupplierArrivalStep[] = ['orders', 'invoices']

/** Hands a newly arrived supplier account to its business agents once; `handled` holds the
 *  arrivals in flight or finished in this process, the ports' ledger those finished before. */
export async function handOverSupplierArrival(
  handled: Set<string>,
  scope: { profileId: string; supplierId: string },
  ports: SupplierArrivalPorts
): Promise<boolean> {
  const arrival = await ports.readArrival()
  if (!arrival) {
    return false
  }
  const key = createHash('sha256')
    .update(
      JSON.stringify([
        'pegolotti-supplier-arrival-v1',
        scope.profileId,
        scope.supplierId,
        arrival.accountKey
      ])
    )
    .digest('hex')
  if (handled.has(key)) {
    return false
  }
  handled.add(key)
  let complete = false
  try {
    const handed = new Set(await ports.handedSteps(key))
    let pending = false
    let failure: { error: unknown } | undefined
    for (const step of steps) {
      if (handed.has(step)) {
        continue
      }
      try {
        if (await ports.handOver(step, `arrival-${step}-${key.slice(0, 48)}`)) {
          await ports.recordStep(key, step)
        } else {
          pending = true
        }
      } catch (error) {
        failure ??= { error }
      }
    }
    if (failure) {
      throw failure.error
    }
    complete = !pending
    return complete
  } finally {
    if (!complete) {
      handled.delete(key)
    }
  }
}

const roleOf = (bot: Bot): SupplierArrivalStep | 'main-assistant' | null =>
  bot.pegolottiManagedRole === 'main-assistant'
    ? 'main-assistant'
    : isPegolottiDocumentAssistant(bot, 'orders')
      ? 'orders'
      : isPegolottiDocumentAssistant(bot, 'invoices')
        ? 'invoices'
        : null

/** Whether the step's agents exist at all, so a missing one is provisioned rather than awaited. */
export function hasSupplierArrivalAgents(bots: readonly Bot[], step: SupplierArrivalStep) {
  return {
    principal: bots.some((bot) => roleOf(bot) === 'main-assistant'),
    recipient: bots.some((bot) => roleOf(bot) === step)
  }
}

/** An agent that can take supplier work now: not paused, past its first run, allowed to read it. */
export function isReadyPegolottiAgent(bot: Bot | undefined, supplierId: string): bot is Bot {
  return Boolean(
    bot && !bot.paused && !bot.firstRun && hasPegolottiSupplierReadAccess(bot, supplierId)
  )
}

/** The step's agents once both can take the handover: not paused, past their first run, and
 *  allowed to read this supplier. Null while the owner or a kickoff still holds one back. */
export function readySupplierArrivalAgents(
  bots: readonly Bot[],
  step: SupplierArrivalStep,
  supplierId: string
): { principal: Bot; recipient: Bot } | null {
  const principal = bots.find((bot) => roleOf(bot) === 'main-assistant')
  const recipient = findPegolottiDocumentAssistant(bots, step)
  if (
    !isReadyPegolottiAgent(principal, supplierId) ||
    !isReadyPegolottiAgent(recipient, supplierId)
  ) {
    return null
  }
  if (
    step === 'orders' &&
    (recipient.agent !== 'codex' || !isPegolottiAssistantPermissionMode(recipient.permissionMode))
  ) {
    return null
  }
  return { principal, recipient }
}

/** Changes whenever an arrival agent may have become ready, to retry waiting arrivals. */
export function supplierArrivalAgentsSignature(bots: readonly Bot[]): string {
  return JSON.stringify(
    bots
      .filter((bot) => roleOf(bot) !== null)
      .map((bot) => [
        bot.id,
        bot.paused ?? false,
        Boolean(bot.firstRun),
        hasNativeSupplierReadAccess(bot),
        bot.pegolottiConnectorReadAccess ?? null
      ])
      .toSorted((first, second) => String(first[0]).localeCompare(String(second[0])))
  )
}
