import * as z from 'zod'

const irreversibleSegment =
  /(?:^|[-_.])(?:add|annul(?:er|ation)?|authorize|cancel(?:lation)?|capture|charge|complete|confirm(?:ation|er)?|create|delete|finalize|finalise|place|post|purchase|refund|rembours(?:er|ement)|remove|save|sign|signature|submit|success|supprimer|suppression|transaction|transfer|update|validat(?:e|ion)|valider)(?:$|[-_.])/i
const combinedAction =
  /^(?:(?:cancel|complete|confirm|create|delete|place|refund|submit|validate)order|paynow|processpayment|chargecard)$/i

const checkoutPath = z
  .string()
  .max(240)
  .regex(/^\/[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*\/?$/)
  .refine((path) =>
    path
      .split('/')
      .every(
        (segment) =>
          segment !== '.' &&
          segment !== '..' &&
          !irreversibleSegment.test(segment) &&
          !combinedAction.test(segment)
      )
  )

export const pegolottiConnectorCheckoutSchema = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('supported'),
    reviewPath: checkoutPath,
    cartPath: checkoutPath.optional()
  }),
  z.strictObject({
    state: z.literal('unavailable'),
    reason: z.string().trim().min(1).max(360)
  }),
  // The live probe could not reach the order minimum: the review stays unread, not absent.
  z.strictObject({
    state: z.literal('unverified'),
    reason: z.string().trim().min(1).max(360)
  })
])

export function validateCheckoutNavigation(
  checkout: z.infer<typeof pegolottiConnectorCheckoutSchema> | undefined,
  cartRoute: string,
  reserved: (string | undefined)[],
  context: z.RefinementCtx
): void {
  if (checkout?.state !== 'supported') {
    return
  }
  const canonical = (path: string) => path.toLowerCase().replace(/\/$/, '')
  const reservedPaths = new Set(
    reserved.filter((path): path is string => path !== undefined).map(canonical)
  )
  const cart = canonical(checkout.cartPath ?? cartRoute)
  if (reservedPaths.has(cart)) {
    context.addIssue({
      code: 'custom',
      path: ['checkout', 'cartPath'],
      message: 'Indique une page du panier dans le navigateur.'
    })
  }
  // Many shops show the order summary on the cart page itself; the probe still reads it before activation.
  if (reservedPaths.has(canonical(checkout.reviewPath))) {
    context.addIssue({
      code: 'custom',
      path: ['checkout', 'reviewPath'],
      message:
        'Le récapitulatif avant paiement doit être une page du panier ou du parcours de commande.'
    })
  }
}
