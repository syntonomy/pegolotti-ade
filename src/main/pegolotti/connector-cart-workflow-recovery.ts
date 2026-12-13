import { connectorDeliveryManifestSchema } from './connector-delivery-manifest'
import { createSupplierConnector } from './supplier-connectors'
import {
  assertConnectorCartJournalScope,
  readConnectorCartSnapshot
} from './connector-cart-probe-journal'
import {
  mutateConnectorWorkflow,
  type ConnectorWorkflowContext
} from './connector-workflow-authoring'
import { connectorWorkflowDigest } from './connector-workflow-digest'
import { sameConnectorLiveCartBaseline as sameCart } from './connector-live-cart-baseline'
import {
  sameConnectorCartContext,
  canRestoreConnectorCartLine
} from './connector-cart-recovery-eligibility'
import { pinPegolottiCartChange } from './supplier-cart-expectation'
import { releaseConnectorCartRestorationLock } from './connector-cart-owner-check'
import type { PegolottiCartChange } from '../../shared/pegolotti-catalogue'
import type { ConnectorCartRecoverySnapshot } from '../../shared/pegolotti-connector-cart-recovery'
import type { ConnectorWorkflowRecord } from '../../shared/pegolotti-connector-workflow'

/**
 * Puts the supplier cart back to its pre-probe state. With `removeOnly`, the app acts alone: it
 * only removes the line its own probe added, never adds or changes another, and never orders.
 * `interruptedBefore` also covers a probe whose process ended before its dossier was locked.
 */
export async function recoverConnectorCartBaseline(
  profileId: string,
  context: ConnectorWorkflowContext,
  options: { removeOnly?: true; interruptedBefore?: number } = {}
): Promise<boolean> {
  let record = await context.store.readWorkflow(context.taskId, context.origin)
  if (
    !context.current() ||
    !record?.cartRecovery ||
    (options.removeOnly && record.cartRecovery.verifiedAt !== undefined) ||
    !(
      record.steps.some((step) => step.diagnosticCode === 'cart-restoration-unverified') ||
      (options.interruptedBefore !== undefined &&
        record.cartRecovery.verifiedAt === undefined &&
        record.updatedAt < options.interruptedBefore)
    )
  ) {
    return false
  }
  let manifest: ReturnType<typeof connectorDeliveryManifestSchema.parse>
  try {
    manifest = connectorDeliveryManifestSchema.parse(JSON.parse(record.draft?.manifest ?? 'null'))
  } catch {
    return false
  }
  const original = record.cartRecovery
  const manual = () =>
    mutateConnectorWorkflow(context, (value) => {
      if (value.cartRecovery?.id !== original.id || value.cartRecovery.profileId !== profileId) {
        throw new Error('connector-cart-recovery-scope-changed')
      }
      value.cartRecovery.manualReviewRequired = true
    })
  let expectedJournalDigest = connectorWorkflowDigest(original)
  try {
    assertConnectorCartJournalScope(record, profileId, manifest, original.id)
  } catch {
    await manual().catch(() => {})
    return false
  }
  let protocol: ReturnType<typeof createSupplierConnector>['adapter']['cart']
  const preservedDraft =
    manifest.version === 4 &&
    !original.baseline.cart.lines.length &&
    original.baseline.contextKey?.[0] === 'easycmd'
      ? original.baseline.contextKey[2]
      : undefined
  const { adapter, session } = createSupplierConnector(
    profileId,
    manifest,
    {
      passive: true,
      ...(preservedDraft && preservedDraft !== 'new' && { preserveEmptyOrderDraft: preservedDraft })
    },
    (cart) => {
      protocol = cart
    }
  )
  const assertCurrent = async () => {
    if (!context.current()) {
      throw new Error('connector-workflow-changed')
    }
    const latest = await context.store.readWorkflow(context.taskId, context.origin)
    if (
      !context.current() ||
      !latest ||
      latest.owner.dispatchId !== context.owner.dispatchId ||
      latest.owner.sessionId !== context.owner.sessionId ||
      latest.owner.fence !== context.owner.fence
    ) {
      throw new Error('connector-cart-recovery-owner-changed')
    }
    if (
      connectorWorkflowDigest(
        assertConnectorCartJournalScope(latest, profileId, manifest, original.id)
      ) !== expectedJournalDigest
    ) {
      throw new Error('connector-cart-recovery-journal-changed')
    }
    record = latest
  }
  const verify = async () => {
    await assertCurrent()
    const account = await adapter.verifyAccount?.()
    if (!account || connectorWorkflowDigest(account) !== original.accountFingerprint) {
      throw new Error('connector-cart-recovery-account-changed')
    }
    await assertCurrent()
    return account
  }
  const update = async (change: (value: ConnectorWorkflowRecord) => void) => {
    const saved = await mutateConnectorWorkflow(context, (value) => {
      if (
        connectorWorkflowDigest(
          assertConnectorCartJournalScope(value, profileId, manifest, original.id)
        ) !== expectedJournalDigest
      ) {
        throw new Error('connector-cart-recovery-journal-changed')
      }
      change(value)
    })
    expectedJournalDigest = connectorWorkflowDigest(saved.cartRecovery)
    return saved
  }
  try {
    const account = await verify()
    const recovery = protocol ?? adapter.cart
    if (!recovery || !adapter.cart) {
      return false
    }
    const matches = (snapshot: ConnectorCartRecoverySnapshot) =>
      sameCart(snapshot.cart, original.baseline.cart) &&
      sameConnectorCartContext(snapshot, original.baseline)
    let current = await readConnectorCartSnapshot(recovery, account)
    await verify()
    if (
      !matches(current) &&
      current.contextKey &&
      recovery.discardEmptyContext &&
      !current.cart.lines.length &&
      !original.baseline.cart.lines.length &&
      original.baseline.contextKey?.[0] === 'easycmd' &&
      original.baseline.contextKey[2] === 'new'
    ) {
      // The probe started without a pending order, so the empty one now selected is its own.
      await recovery.discardEmptyContext(account, current.contextKey, async () => {
        await verify()
      })
      current = await readConnectorCartSnapshot(recovery, account)
      await verify()
    }
    if (!matches(current)) {
      if (!canRestoreConnectorCartLine(original, current)) {
        await manual()
        return false
      }
      const line = current.cart.lines.find((entry) => entry.productId === original.product.id)
      const quantity =
        original.baseline.cart.lines.find((entry) => entry.productId === original.product.id)
          ?.quantity ?? 0
      const change: PegolottiCartChange =
        quantity === 0
          ? { kind: 'remove', lineId: line!.id }
          : line
            ? { kind: 'set-quantity', lineId: line.id, quantity }
            : { kind: 'add', productId: original.product.id, quantity }
      if (options.removeOnly && change.kind !== 'remove') {
        return false
      }
      const expected = pinPegolottiCartChange(current.cart, change, line, current.contextKey)
      await update((value) => {
        const journal = value.cartRecovery!
        if (connectorWorkflowDigest(journal) !== connectorWorkflowDigest(original)) {
          throw new Error('connector-cart-recovery-journal-changed')
        }
        journal.lastConfirmed = current
        journal.pending = { beforeQuantity: line?.quantity ?? 0, quantity, restoring: true }
      })
      try {
        await recovery.change(account, change, original.product, expected, async () => {
          await verify()
        })
      } catch {
        await verify()
      }
      current = await readConnectorCartSnapshot(recovery, account)
      await verify()
      if (!matches(current)) {
        await manual()
        return false
      }
    }
    const candidate = await readConnectorCartSnapshot(adapter.cart, account)
    await verify()
    if (!sameCart(candidate.cart, original.baseline.cart)) {
      await manual()
      return false
    }
    await update((value) => {
      value.cartRecovery!.lastConfirmed = current
      value.cartRecovery!.verifiedAt = Date.now()
      delete value.cartRecovery!.manualReviewRequired
      delete value.cartRecovery!.pending
      releaseConnectorCartRestorationLock(value, Date.now())
      const probe = value.steps.find((step) => step.phase === 'recette-portail')
      if (options.interruptedBefore !== undefined && probe?.state === 'running') {
        Object.assign(probe, { state: 'ready', blockedBy: [] })
      }
    })
    return true
  } catch (error) {
    if (error instanceof Error && error.message === 'connector-cart-recovery-account-changed') {
      await manual().catch(() => {})
    }
    return false
  } finally {
    session.close()
  }
}
