import type { PegolottiConnectorPortalStatus } from '../../shared/pegolotti-connector-checklist'
import type {
  PegolottiConnectorProgress,
  PegolottiConnectorProgressCapability as Capability,
  PegolottiConnectorProgressStepId as StepId
} from '../../shared/pegolotti-connector-progress'
import type { PegolottiConnectorReceipt } from '../../shared/pegolotti-maintenance-validation'
import type { ConnectorProgressEvent } from './connector-progress-events'
import {
  connectorProgressCapabilities,
  emptyConnectorProgressCapability
} from './connector-progress-report'

export type ConnectorProgressScope = {
  profileId: string
  taskId: string
  dispatchId: string | null
  sessionId?: string
  startedAt?: number
  state: string
  activationPending?: boolean
  portalStatus?: PegolottiConnectorPortalStatus
  receipt: PegolottiConnectorReceipt | null
}

function nativeReceiptCapabilities(receipt: PegolottiConnectorReceipt | null): Capability[] {
  const live = receipt?.status === 'activated' ? receipt.recipeProof?.liveRead : undefined
  if (!live) {
    return []
  }
  const catalogue = live.catalogueRead
  return connectorProgressCapabilities.flatMap((id) => {
    const proven =
      id === 'catalogue'
        ? catalogue?.complete
        : id === 'prices'
          ? Boolean(catalogue?.products && catalogue.pricedProducts === catalogue.products)
          : id === 'photos'
            ? Boolean(catalogue?.imageUrls)
            : id === 'minQuantity'
              ? Boolean(catalogue?.minimums)
              : id === 'quantityStep'
                ? Boolean(catalogue?.quantitySteps)
                : id === 'stock'
                  ? Boolean(catalogue?.stockEvidence)
                  : id === 'cart'
                    ? live.cartRead
                    : id === 'orders'
                      ? Boolean(live.ordersRead)
                      : id === 'invoices'
                        ? Boolean(live.invoicesRead)
                        : id === 'promotions'
                          ? Boolean(live.promotionsRead)
                          : id === 'offer'
                            ? Boolean(live.offerRead)
                            : id === 'orderRequirements'
                              ? Boolean(live.orderRequirements?.length)
                              : false
    if (!proven) {
      return []
    }
    const capability = emptyConnectorProgressCapability(id)
    capability.source = 'native-read'
    capability.phases = { discovery: 'verified', script: 'verified', test: 'verified' }
    if (id === 'photos' || id === 'cart') {
      capability.phases.test = 'pending'
      if (id === 'photos') {
        capability.detail = 'image-load-unverified'
      }
    }
    if (id === 'orders') {
      capability.count = live.ordersRead?.listed
      capability.detail = 'sampled'
    }
    if (id === 'catalogue' || id === 'prices') {
      capability.count = catalogue?.products
    }
    return [capability]
  })
}

function capabilityState(phases: Capability['phases']): Capability['state'] {
  const states = Object.values(phases)
  return states.every((entry) => entry === 'unsupported')
    ? 'unsupported'
    : states.includes('failed')
      ? 'failed'
      : states.includes('running')
        ? 'running'
        : states.every((entry) => entry === 'verified')
          ? 'verified'
          : 'pending'
}

function mergeCapability(before: Capability, next: Capability): Capability {
  const phases = { ...before.phases }
  for (const phase of ['discovery', 'script', 'test'] as const) {
    if (next.phases[phase] !== 'pending') {
      phases[phase] = next.phases[phase]
    }
  }
  return { ...before, ...next, phases, state: capabilityState(phases) }
}

export function projectConnectorProgress(
  scope: ConnectorProgressScope,
  events: readonly ConnectorProgressEvent[]
): PegolottiConnectorProgress {
  const stepIds: StepId[] = ['connection', 'discovery', 'scripts', 'tests', 'activation']
  const progress: PegolottiConnectorProgress = {
    dispatchId: scope.dispatchId,
    steps: stepIds.map((id) => ({ id, state: 'pending' })),
    capabilities: connectorProgressCapabilities.map(emptyConnectorProgressCapability)
  }
  let manifestDigest: string | null | undefined
  for (const event of events) {
    if (
      event.manifestDigest !== undefined &&
      (event.manifestDigest === null || event.manifestDigest !== manifestDigest)
    ) {
      manifestDigest = event.manifestDigest
      progress.capabilities = progress.capabilities.map((capability) => ({
        id: capability.id,
        state: 'pending',
        phases: {
          discovery:
            capability.phases.discovery === 'unsupported' ? 'pending' : capability.phases.discovery,
          script: 'pending',
          test: 'pending'
        }
      }))
      for (const step of progress.steps) {
        if (step.id === 'scripts' || step.id === 'tests' || step.id === 'activation') {
          step.state = 'pending'
          delete step.observedAt
        }
      }
    }
    const step = progress.steps.find((entry) => entry.id === event.step.id)
    if (step) {
      Object.assign(step, event.step)
    }
    if (event.connectionVerified) {
      Object.assign(progress.steps[0]!, { state: 'verified', observedAt: event.observedAt })
    }
    if (event.validated) {
      progress.capabilities = progress.capabilities.map((capability) => {
        const phases = { ...capability.phases }
        for (const phase of ['discovery', 'script', 'test'] as const) {
          if (phases[phase] === 'failed' || phases[phase] === 'running') {
            phases[phase] = 'pending'
          }
        }
        return { ...capability, phases, state: capabilityState(phases) }
      })
    }
    for (const next of event.capabilities) {
      const index = progress.capabilities.findIndex((entry) => entry.id === next.id)
      if (index !== -1) {
        progress.capabilities[index] = event.validated
          ? next
          : mergeCapability(progress.capabilities[index]!, next)
      }
    }
    if (event.validated) {
      for (const id of ['discovery', 'scripts'] as const) {
        Object.assign(
          progress.steps.find((entry) => entry.id === id)!,
          {
            state: 'verified',
            observedAt: event.observedAt
          }
        )
      }
    }
    progress.lastActivity = {
      kind: event.step.id,
      state: event.step.state,
      observedAt: event.observedAt
    }
  }
  for (const next of nativeReceiptCapabilities(scope.receipt)) {
    const index = progress.capabilities.findIndex((entry) => entry.id === next.id)
    const before = progress.capabilities[index]!
    progress.capabilities[index] = mergeCapability(before, {
      ...next,
      ...(before.implementation && { implementation: before.implementation })
    })
  }
  const connection = progress.steps[0]!
  if (scope.receipt?.status === 'activated' && scope.receipt.recipeProof?.liveRead) {
    for (const step of progress.steps) {
      step.state = 'verified'
    }
  }
  if (scope.portalStatus === 'connected' || scope.portalStatus === 'resume-failed') {
    connection.state = 'verified'
  } else if (scope.portalStatus === 'opening' || scope.portalStatus === 'awaiting-login') {
    connection.state = 'running'
  }
  const activation = progress.steps[4]!
  if (scope.receipt?.status === 'activated') {
    activation.state = 'verified'
    if (progress.lastActivity?.kind === 'activation') {
      progress.lastActivity.state = 'verified'
    }
  } else if (scope.receipt?.status === 'rejected') {
    activation.state = 'failed'
  } else if (scope.activationPending) {
    activation.state = 'running'
  }
  if (
    !scope.activationPending &&
    ['failed', 'blocked', 'cancelled', 'completed'].includes(scope.state)
  ) {
    progress.capabilities = progress.capabilities.map((capability) => {
      const phases = { ...capability.phases }
      for (const phase of ['discovery', 'script', 'test'] as const) {
        if (phases[phase] === 'running') {
          phases[phase] = 'pending'
        }
      }
      return mergeCapability(emptyConnectorProgressCapability(capability.id), {
        ...capability,
        phases
      })
    })
    for (const step of progress.steps) {
      if (step.id !== 'connection' && step.state === 'running') {
        step.state = 'pending'
      }
    }
    if (
      progress.lastActivity?.kind !== 'connection' &&
      progress.lastActivity?.state === 'running'
    ) {
      progress.lastActivity.state = 'pending'
    }
  }
  return progress
}
