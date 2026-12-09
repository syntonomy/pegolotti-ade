import { pegolottiConnectorCheckoutSchema } from '../../shared/pegolotti-connector-checkout'
import type { SupplierCheckoutTarget } from './supplier-checkout-browser'
import { requireSupplierCheckoutTarget } from './supplier-checkout-browser'
import { requireSupplierResponse } from './declarative-supplier-response'
import { SupplierPortalContractError } from './supplier-failure-log'
import { attribute, elements, parseHtml } from './supplier-html'

export type SupplierCheckoutProbe = {
  reviewObserved: boolean
  reviewVerified: boolean
  reviewPath?: string
}

export async function inspectSupplierCheckout(
  target: SupplierCheckoutTarget,
  origin: string,
  read: (url: URL) => Promise<Response>,
  assertCurrent: () => void,
  record: (proof: SupplierCheckoutProbe) => void
) {
  requireSupplierCheckoutTarget(target, (value) => URL.parse(value)?.origin === origin)
  assertCurrent()
  if (!target.reviewUrl) {
    record({ reviewObserved: false, reviewVerified: false })
    return 'cart' as const
  }
  const review = new URL(target.reviewUrl)
  if (
    review.search ||
    !pegolottiConnectorCheckoutSchema.safeParse({ state: 'supported', reviewPath: review.pathname })
      .success
  ) {
    throw new SupplierPortalContractError(
      'La route du récapitulatif ne permet pas une lecture sans engagement.'
    )
  }
  record({ reviewObserved: true, reviewVerified: false, reviewPath: review.pathname })
  const response = await read(review)
  assertCurrent()
  requireSupplierResponse(response)
  if (
    response.redirected ||
    response.url !== review.href ||
    !/^text\/html\b/i.test(response.headers.get('content-type') ?? '')
  ) {
    throw new SupplierPortalContractError(
      'Le récapitulatif ne confirme pas la page de lecture attendue.'
    )
  }
  const body = await response.text()
  assertCurrent()
  if (
    !body.trim() ||
    body.length > 8 * 1024 * 1024 ||
    elements(
      parseHtml(body),
      (node) => node.tagName === 'input' && attribute(node, 'type')?.toLowerCase() === 'password'
    ).length
  ) {
    throw new SupplierPortalContractError(
      'Le récapitulatif ne confirme pas une page authentifiée exploitable.'
    )
  }
  record({ reviewObserved: true, reviewVerified: true, reviewPath: review.pathname })
  return 'checkout' as const
}
