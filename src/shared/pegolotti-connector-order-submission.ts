const finalOrderAction =
  /(?:checkout|payment|placeorder|submitorder|confirmorder|validateorder|createorder|sendorder|completeorder|finalizeorder|finaliseorder|purchase|paynow|chargecard|validercmd|validercommande|confirmercommande|envoyercommande)/i
const finalOrderVerb =
  /(?:placeorder|submitorder|confirmorder|validateorder|createorder|sendorder|completeorder|finalizeorder|finaliseorder|paynow|chargecard|validercmd|validercommande|confirmercommande|envoyercommande)/i

export function isConnectorOrderSubmission(value: string): boolean {
  return finalOrderAction.test(value.replace(/[^A-Za-z]/g, ''))
}

/** Only the verbs that submit: a read naming `paymentTerms` or `checkoutSettings` is not one. */
export function isConnectorOrderSubmissionVerb(value: string): boolean {
  return finalOrderVerb.test(value.replace(/[^A-Za-z]/g, ''))
}

const orderSubject = /(?:checkout|payment|purchase|paiement)/i
const submittingWord =
  /(?:^|-)(?:submit|complete|place|confirm|process|capture|finali[sz]e|validate|valider|confirmer|pay|payer|execute|commit|create|send|envoyer)(?:-|$)/i

/** A short name that submits: a submitting verb, or an order word next to one (`CheckoutComplete`). */
export function isConnectorOrderSubmissionAction(value: string): boolean {
  if (isConnectorOrderSubmissionVerb(value)) {
    return true
  }
  const words = value
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .replace(/[^A-Za-z]+/g, '-')
    .toLowerCase()
  return orderSubject.test(words) && submittingWord.test(words)
}

/** A non-read request path that submits: `/api/checkout` does, `/api/checkout/cart` or `/purchase-orders/search` do not. */
export function isConnectorOrderSubmissionPath(path: string): boolean {
  const last = path.split('/').findLast(Boolean) ?? ''
  return isConnectorOrderSubmissionAction(path) || orderSubject.test(last)
}
