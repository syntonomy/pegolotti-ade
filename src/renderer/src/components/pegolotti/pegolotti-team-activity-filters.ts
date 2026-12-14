import { pegolottiSupplierName, type PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import type { PegolottiWorldActor } from './world/usePegolottiWorldActors'

export function hasObservedConversation(actor: PegolottiWorldActor): boolean {
  return actor.state !== 'idle' && Boolean(actor.session)
}

export function waitingWithoutConversation(actor: PegolottiWorldActor): boolean {
  return (
    (actor.state === 'waiting' || actor.state === 'error') &&
    Boolean(actor.action || actor.usageLimit)
  )
}

export function hasTeamActivity(actor: PegolottiWorldActor): boolean {
  return Boolean(
    actor.productReview ||
    actor.invoiceAnalysis ||
    actor.invoiceBacklog ||
    actor.invoiceDelegation ||
    actor.productOrderCases ||
    actor.basketCartActivity ||
    actor.supplierWork?.length ||
    actor.orchestratedWork?.length ||
    hasObservedConversation(actor) ||
    waitingWithoutConversation(actor)
  )
}

function incidentSupplier(work: NonNullable<PegolottiWorldActor['orchestratedWork']>[number]) {
  return work.task.kind === 'incident' ? (work.task.log.supplierId ?? undefined) : undefined
}

export function teamActivitySuppliers(actors: readonly PegolottiWorldActor[]) {
  const suppliers = new Map<PegolottiLiveSupplierId, string>()
  const add = (id: PegolottiLiveSupplierId | undefined, name?: string) => {
    if (id && (name || !suppliers.has(id))) {
      suppliers.set(id, name ?? pegolottiSupplierName(id))
    }
  }
  for (const actor of actors) {
    add(actor.worksite?.supplierId, actor.worksite?.supplierName)
    add(actor.portalSupplierId)
    add(actor.invoiceAnalysis?.supplierId)
    add(actor.invoiceBacklog?.supplierId)
    add(actor.invoiceDelegation?.supplierId, actor.invoiceDelegation?.supplierName)
    add(actor.basketCartActivity?.supplierId)
    for (const { supplierId, supplierName } of actor.basketCartActivity?.verified ?? []) {
      add(supplierId, supplierName)
    }
    for (const work of actor.supplierWork ?? []) {
      add(work.supplierId, work.supplierName)
    }
    for (const work of actor.orchestratedWork ?? []) {
      add(incidentSupplier(work))
    }
  }
  return [...suppliers].sort((left, right) => left[1].localeCompare(right[1], 'fr'))
}

export function filterTeamActorActivity(
  actor: PegolottiWorldActor,
  supplierId: string,
  dateRange: { from: number; through: number } | null
): PegolottiWorldActor {
  if (supplierId === 'all' && !dateRange) {
    return actor
  }

  const matches = (supplier: PegolottiLiveSupplierId | undefined, at: number | undefined) =>
    (supplierId === 'all' || supplier === supplierId) &&
    (!dateRange || (at !== undefined && at >= dateRange.from && at <= dateRange.through))

  const {
    invoiceAnalysis: analysis,
    invoiceBacklog: backlog,
    invoiceDelegation: delegation,
    productReview: review,
    basketCartActivity: cart
  } = actor
  const invoiceAnalysis =
    analysis && matches(analysis.supplierId, Date.parse(analysis.startedAt)) ? analysis : undefined
  const invoiceBacklog =
    backlog && matches(backlog.supplierId, Date.parse(backlog.lastFailure?.failedAt ?? ''))
      ? backlog
      : undefined
  const observedSession = actor.session && matches(actor.portalSupplierId, actor.sessionObservedAt)

  return {
    ...actor,
    action: observedSession ? actor.action : undefined,
    usageLimit: observedSession ? actor.usageLimit : undefined,
    session: observedSession ? actor.session : undefined,
    invoiceAnalysis,
    invoiceBacklog,
    invoiceBatchSupplierId: (invoiceAnalysis ?? invoiceBacklog)?.supplierId,
    invoiceDelegation:
      delegation && matches(delegation.supplierId, delegation.observedAt) ? delegation : undefined,
    productReview:
      review && matches(undefined, review.proof?.step?.observedAt ?? review.proof?.observedAt)
        ? review
        : undefined,
    productOrderCases: undefined,
    basketCartActivity:
      cart &&
      (matches(cart.currentStep?.supplierId, cart.observedAt) ||
        matches(cart.supplierId, cart.observedAt) ||
        cart.verified.some(({ supplierId }) => matches(supplierId, cart.observedAt)))
        ? cart
        : undefined,
    supplierWork: actor.supplierWork?.filter((work) => matches(work.supplierId, work.observedAt)),
    orchestratedWork: actor.orchestratedWork?.filter((work) =>
      matches(
        incidentSupplier(work),
        work.observedAt ??
          (work.task.kind === 'incident' ? Date.parse(work.task.log.lastAt) : undefined)
      )
    )
  }
}
