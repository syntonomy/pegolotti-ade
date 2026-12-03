import type { InvoiceProductProcessingOpenRequest } from '../../shared/pegolotti-invoice-product-processing'
import type { PegolottiService } from '../pegolotti'
import { resolveInvoiceProductProcessingTarget } from '../pegolotti/pegolotti-invoice-product-processing-target'
import { productCaseLinkScope } from './pegolotti-product-case-link'

export async function openInvoiceProductProcessingLink(
  service: PegolottiService,
  request: InvoiceProductProcessingOpenRequest,
  stillInWindow: () => boolean
) {
  const { supplierId, caseId, evidenceRevision } = request
  const ref = { supplierId, caseId, evidenceRevision }
  const scope = productCaseLinkScope(service, request.profileId, stillInWindow)
  if (!scope) {
    return null
  }
  const read = async () => {
    const delivery = await scope.readDelivery(ref)
    if (!delivery) {
      return null
    }
    const cases = service.orderCatalogueCases
    const proof = await cases.invoiceDocuments.proof(request)
    if (
      !proof ||
      proof.sourceHash !== request.sourceHash ||
      proof.analysisHash !== request.analysisHash
    ) {
      return null
    }
    const orderCase = await cases.read(ref)
    if (!orderCase || orderCase.orderId !== proof.orderId || orderCase.source.kind !== 'invoice') {
      return null
    }
    const page = proof.pages[orderCase.lineNumber - 1]
    if (
      page == null ||
      orderCase.source.invoiceId !== proof.invoiceId ||
      orderCase.source.page !== page
    ) {
      return null
    }
    return { proof, page, orderCase, delivery }
  }
  const before = await read()
  if (!before) {
    return null
  }
  const { operationId, sessionId } = before.delivery
  try {
    const reader = await scope.host.journalReads(sessionId)
    const { snapshot } = await reader.operationWindow({
      operationIds: [operationId],
      withoutToolOutput: true
    })
    const current = await read()
    if (current?.delivery.operationId !== operationId || current.delivery.sessionId !== sessionId) {
      return null
    }
    const invoiceRequest = {
      ...ref,
      profileId: request.profileId,
      invoiceId: current.proof.invoiceId,
      sourceHash: request.sourceHash
    }
    return resolveInvoiceProductProcessingTarget({
      request: invoiceRequest,
      reconstruction: {
        ...invoiceRequest,
        orderId: current.proof.orderId,
        accountKey: current.proof.accountKey,
        invoicePage: current.page,
        orderLine: current.orderCase.lineNumber
      },
      currentScope: {
        profileId: request.profileId,
        accountKey: current.proof.accountKey,
        sourceHash: current.proof.sourceHash
      },
      recipient: current.delivery,
      orderCase: current.orderCase,
      delivery: current.delivery,
      journal: snapshot
    })
  } catch {
    return null
  }
}
