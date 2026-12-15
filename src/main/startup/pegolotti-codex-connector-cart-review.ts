import type { z } from 'zod'
import type { connectorCartReviewInput } from './pegolotti-codex-connector-portal-input'
import {
  recordConnectorWorkflowObservation,
  type ConnectorWorkflowContext
} from '../pegolotti/connector-workflow-authoring'
import type { createConnectorPortalDiscovery } from '../pegolotti/connector-portal-discovery'
import { recordConnectorCartReview } from '../pegolotti/connector-cart-review'
import { connectorPathKey } from '../pegolotti/connector-portal-origin-scope'
import { connectorWorkflowDigest } from '../pegolotti/connector-workflow-plan'
import { SupplierPortalContractError } from '../pegolotti/supplier-failure-log'
import type { CodexStructuredDynamicToolOrigin } from '../codex/structured/tools/codex-structured-dynamic-tool'
import type { pegolottiCodexConnectorWorkerOrigin } from './pegolotti-codex-connector-worker-origin'

export async function readConnectorOrderEntry(
  scope: NonNullable<Awaited<ReturnType<typeof pegolottiCodexConnectorWorkerOrigin>>>,
  origin: CodexStructuredDynamicToolOrigin,
  input: true | z.infer<typeof connectorCartReviewInput>,
  discovery: ReturnType<typeof createConnectorPortalDiscovery>,
  current: () => boolean,
  attachLinked?: (address: string) => Promise<unknown>
) {
  if (input === true) {
    return discovery.readOrderDraftEvidence(current)
  }
  const { connectorWorkerWorkflowContext } = await import('./pegolotti-codex-connector-workflow')
  const { connectorWorkerLinkedOrigins } =
    await import('./pegolotti-codex-connector-workflow-observation')
  return reviewConnectorCartEntry(
    { ...connectorWorkerWorkflowContext(scope, origin), current },
    input,
    discovery,
    connectorWorkerLinkedOrigins(scope),
    attachLinked
  )
}

export async function reviewConnectorCartEntry(
  context: ConnectorWorkflowContext,
  input: z.infer<typeof connectorCartReviewInput>,
  discovery: Pick<
    ReturnType<typeof createConnectorPortalDiscovery>,
    'readEvidence' | 'readCapabilityRequirements'
  >,
  linkedOrigins: readonly string[] = [],
  // Attaches and relays a linked source first, as chemin does, before ADE rereads it.
  attachLinked?: (address: string) => Promise<unknown>
) {
  const assertCurrent = () => {
    if (!context.current()) {
      throw new SupplierPortalContractError('La demande fournisseur a changé pendant cet examen.')
    }
  }
  assertCurrent()
  const record = await context.store.readWorkflow(context.taskId, context.origin)
  assertCurrent()
  if (!record || connectorWorkflowDigest(record.owner) !== connectorWorkflowDigest(context.owner)) {
    throw new SupplierPortalContractError('L’examen exige le workflow courant du fournisseur.')
  }
  const paths = input.sources.map((path) => {
    const url = URL.parse(path, context.origin)
    const key = url && connectorPathKey(context.origin, url)
    if (
      !url ||
      !key ||
      (url.origin !== context.origin && !linkedOrigins.includes(url.origin)) ||
      url.username ||
      url.password ||
      url.hash ||
      !record.observedPaths?.includes(key)
    ) {
      throw new SupplierPortalContractError('Examine les sources authentifiées avant de conclure.')
    }
    return { requested: path, path: key, linked: url.origin !== context.origin }
  })
  const observations = new Map<string, unknown[]>()
  for (const { requested, path, linked } of paths) {
    assertCurrent()
    if (linked) {
      await attachLinked?.(requested)
      assertCurrent()
    }
    const evidence = await discovery.readEvidence(requested, context.current)
    assertCurrent()
    const observedCart = discovery
      .readCapabilityRequirements()
      .some(({ capability, state }) => capability === 'cart' && state === 'verified')
    if (observedCart) {
      await recordConnectorWorkflowObservation({ ...context, role: 'cart', state: 'verified' })
    }
    if (evidence.catalogueProtocol === 'easycmd' || observedCart) {
      throw new SupplierPortalContractError(
        'Un parcours de panier a été observé. Qualifie ses lecteurs et sa sonde réelle.'
      )
    }
    observations.set(path, [...(observations.get(path) ?? []), evidence])
  }
  const sources = [...observations].map(([path, pages]) => ({
    path,
    digest: connectorWorkflowDigest(pages)
  }))
  await recordConnectorCartReview(context, {
    classification: input.classification,
    sources,
    reason: input.raison
  })
  assertCurrent()
  return {
    orderEntry: {
      status: 'reviewed',
      source: 'agent-review',
      classification: input.classification,
      sources,
      reason: input.raison
    },
    writes: 'not-executed'
  }
}
