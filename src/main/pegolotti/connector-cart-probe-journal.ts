import { randomUUID } from 'node:crypto'
import {
  connectorCartRecoverySchema,
  connectorCartRecoverySnapshotSchema,
  type ConnectorCartRecovery,
  type ConnectorCartRecoverySnapshot
} from '../../shared/pegolotti-connector-cart-recovery'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import type { ConnectorWorkflowRecord } from '../../shared/pegolotti-connector-workflow'
import type { SupplierAdapter, SupplierCatalogueProduct } from './supplier-adapter'
import {
  connectorDeliveryManifestSchema,
  type ConnectorDeliveryManifest
} from './connector-delivery-manifest'
import type { ConnectorAuthoringInput } from './connector-authoring-validation'
import {
  mutateConnectorWorkflow,
  type ConnectorWorkflowContext
} from './connector-workflow-authoring'
import { connectorWorkflowDigest } from './connector-workflow-digest'
import { sameConnectorLiveCartBaseline } from './connector-live-cart-baseline'
import { ConnectorLiveCartProbeError } from './connector-live-cart-probe-error'
import type { PegolottiLogReporter } from './pegolotti-logs'

const manifestDigest = (manifest: unknown) =>
  connectorWorkflowDigest(connectorDeliveryManifestSchema.parse(manifest))

function draftManifestDigest(record: ConnectorWorkflowRecord): string {
  try {
    return manifestDigest(JSON.parse(record.draft?.manifest ?? 'null'))
  } catch {
    throw new ConnectorLiveCartProbeError('journal-scope-changed')
  }
}

export async function readConnectorCartSnapshot(
  cart: NonNullable<SupplierAdapter['cart']>,
  account: string
): Promise<ConnectorCartRecoverySnapshot> {
  const snapshot = cart.readWithContext
    ? await cart.readWithContext(account)
    : { cart: await cart.read(account), contextKey: null }
  return connectorCartRecoverySnapshotSchema.parse({
    cart: snapshot.cart,
    contextKey: snapshot.contextKey
  })
}

export function assertConnectorCartJournalScope(
  record: ConnectorWorkflowRecord,
  profileId: string,
  manifest: ConnectorDeliveryManifest,
  id?: string
): ConnectorCartRecovery {
  const journal = record.cartRecovery
  if (
    !journal ||
    (id && journal.id !== id) ||
    journal.profileId !== profileId ||
    journal.taskId !== record.taskId ||
    record.origin !== manifest.origin ||
    journal.manifestDigest !== manifestDigest(manifest) ||
    draftManifestDigest(record) !== journal.manifestDigest
  ) {
    throw new ConnectorLiveCartProbeError('journal-scope-changed')
  }
  return journal
}

export function createConnectorCartProbeJournal(
  profileId: string,
  manifest: ConnectorDeliveryManifest,
  context: ConnectorWorkflowContext,
  report?: PegolottiLogReporter
) {
  const id = randomUUID()
  // A probe write reached the real supplier cart: the owner's journal keeps a trace of it.
  const journalCartChange = (journal: ConnectorCartRecovery) => {
    try {
      report?.({
        code: 'cart-changed',
        operation: 'cart',
        supplierId: journal.baseline.cart.supplierId
      })
    } catch {
      // The owner's journal must never interrupt the probe or its restoration.
    }
  }
  let expectedDigest: string | undefined
  const update = async (apply: (journal: ConnectorCartRecovery) => void) => {
    const saved = await mutateConnectorWorkflow(context, (record) => {
      const journal = assertConnectorCartJournalScope(record, profileId, manifest, id)
      if (expectedDigest && connectorWorkflowDigest(journal) !== expectedDigest) {
        throw new Error('connector-cart-recovery-intent-changed')
      }
      apply(journal)
    })
    expectedDigest = connectorWorkflowDigest(saved.cartRecovery)
  }
  return {
    async begin(
      account: string,
      baseline: PegolottiSupplierCart,
      product: SupplierCatalogueProduct,
      native: ConnectorCartRecoverySnapshot
    ) {
      const journal = connectorCartRecoverySchema.parse({
        id,
        profileId,
        taskId: context.taskId,
        manifestDigest: manifestDigest(manifest),
        accountFingerprint: connectorWorkflowDigest(account),
        baseline: { cart: baseline, contextKey: native.contextKey },
        product,
        lastConfirmed: native
      })
      // The lock follows the supplier account: any dossier of this portal can hold it.
      if (await context.store.hasOpenCartRecovery?.(context.origin)) {
        throw new Error('cart-restoration-unverified')
      }
      const saved = await mutateConnectorWorkflow(context, (record) => {
        if (record.cartRecovery && record.cartRecovery.verifiedAt === undefined) {
          throw new Error('cart-restoration-unverified')
        }
        if (draftManifestDigest(record) !== journal.manifestDigest) {
          throw new ConnectorLiveCartProbeError('journal-scope-changed')
        }
        record.cartRecovery = journal
      })
      expectedDigest = connectorWorkflowDigest(saved.cartRecovery)
    },
    async intent(before: ConnectorCartRecoverySnapshot, quantity: number, restoring: boolean) {
      await update((journal) => {
        journal.lastConfirmed = before
        journal.pending = {
          beforeQuantity:
            before.cart.lines.find((line) => line.productId === journal.product.id)?.quantity ?? 0,
          quantity,
          restoring
        }
        delete journal.verifiedAt
      })
    },
    async authorize() {
      if (!context.current()) {
        throw new Error('connector-workflow-changed')
      }
      const record = await context.store.readWorkflow(context.taskId, context.origin)
      if (
        !context.current() ||
        !record ||
        record.owner.dispatchId !== context.owner.dispatchId ||
        record.owner.sessionId !== context.owner.sessionId ||
        record.owner.fence !== context.owner.fence ||
        !assertConnectorCartJournalScope(record, profileId, manifest, id).pending ||
        connectorWorkflowDigest(record.cartRecovery) !== expectedDigest
      ) {
        throw new Error('connector-cart-recovery-intent-changed')
      }
    },
    async confirmed(snapshot: ConnectorCartRecoverySnapshot) {
      let written: ConnectorCartRecovery | undefined
      await update((journal) => {
        journal.lastConfirmed = snapshot
        delete journal.pending
        written = journal
      })
      if (written) {
        journalCartChange(written)
      }
    },
    async restored(snapshot: ConnectorCartRecoverySnapshot) {
      await update((journal) => {
        if (
          !sameConnectorLiveCartBaseline(snapshot.cart, journal.baseline.cart) ||
          JSON.stringify(snapshot.contextKey) !== JSON.stringify(journal.baseline.contextKey)
        ) {
          throw new Error('connector-cart-recovery-baseline-changed')
        }
        journal.verifiedAt = Date.now()
        delete journal.pending
      })
    }
  }
}
export type ConnectorCartProbeJournal = ReturnType<typeof createConnectorCartProbeJournal>

export function connectorCartProbeJournalForInput(
  input: ConnectorAuthoringInput,
  manifest: ConnectorDeliveryManifest
) {
  return input.workflow
    ? createConnectorCartProbeJournal(
        input.profileId,
        manifest,
        {
          store: input.workflow.store,
          owner: input.workflow.owner,
          taskId: input.request.taskId,
          origin: input.request.origin,
          current: input.current
        },
        input.workflow.report
      )
    : undefined
}
