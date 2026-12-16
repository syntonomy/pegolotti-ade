import * as z from 'zod'
import { pegolottiConnectorIdentity } from './pegolotti-connector-identity'
import { isConnectorOrderSubmission } from './pegolotti-connector-order-submission'
import {
  connectorHtmlSelectorSchema,
  connectorProjectionPathSchema,
  connectorScriptId
} from './pegolotti-connector-projection'

const reservedSegment =
  /(?:^|[-_.])(?:checkout|payment|payments|purchase|submit|place-order|confirm-order)(?:$|[-_.])/i

function isConnectorPath(value: string): boolean {
  return (
    /^\/(?:[A-Za-z0-9._~-]+\/)*[A-Za-z0-9._~-]*$/.test(value) &&
    !value.split('/').some((segment) => segment === '.' || segment === '..')
  )
}

export const loginPath = z.string().max(240).refine(isConnectorPath)
// A linked shop's page qualified by its origin, without query or fragment.
export const linkedPagePath = z
  .string()
  .max(480)
  .refine((value) => {
    const url = URL.parse(value)
    return (
      url !== null &&
      value === url.origin + url.pathname &&
      url.pathname.length <= 240 &&
      isConnectorPath(url.pathname) &&
      pegolottiConnectorIdentity.origin.safeParse(url.origin).success
    )
  })
// A workflow source: a primary path, or a linked shop's page qualified by its origin.
export const observedPath = z.union([loginPath, linkedPagePath])
export const route = loginPath.refine(
  (value) => value !== '/' && !value.split('/').some((segment) => reservedSegment.test(segment))
)

export function isPrestaShopCategoryPath(path: string): boolean {
  return (
    path.length <= 240 && /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?[1-9]\d{0,8}-[a-z0-9-]+$/i.test(path)
  )
}

export const prestaShopCatalogueSchema = z.strictObject({
  indexPath: z.union([z.literal('/'), route]),
  categoryPaths: z
    .array(route.refine(isPrestaShopCategoryPath))
    .min(1)
    .max(256)
    .refine((paths) => new Set(paths).size === paths.length)
})

export const cartRoute = route.refine((value) => !isConnectorOrderSubmission(value))
export const parameter = z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/)
const privatePreviewSegment =
  /(?:^|[-_.])(?:account|auth|basket|cart|checkout|compte|connexion|factures?|history|historique|invoices?|login|logout|orders?|paiement|panier|password|payments?|purchase|submit)(?:$|[-_.])/i
const previewPath = loginPath.refine(
  (path) =>
    !path
      .split('/')
      .some((segment) => privatePreviewSegment.test(segment) || reservedSegment.test(segment))
)
export const dispatchOffer = z.strictObject({
  path: previewPath.pipe(route),
  referenceParameter: parameter
})

const previewIdentifier = z.string().regex(/^[A-Za-z][A-Za-z0-9:_.-]{0,79}$/)
const previewAccount = z.discriminatedUnion('kind', [
  z
    .strictObject({
      kind: z.literal('element'),
      selector: connectorHtmlSelectorSchema,
      take: z.enum(['text', 'attribute']),
      attribute: previewIdentifier.optional()
    })
    .refine((value) => (value.take === 'attribute') === Boolean(value.attribute)),
  z.strictObject({
    kind: z.literal('get'),
    scriptId: connectorScriptId,
    path: connectorProjectionPathSchema.min(1)
  })
])
export const unsupportedPreview = z.strictObject({
  kind: z.literal('unsupported'),
  reason: z.string().trim().min(1).max(360)
})
export const htmlPreview = z.strictObject({
  kind: z.literal('html'),
  path: previewPath,
  account: previewAccount,
  products: connectorHtmlSelectorSchema,
  recipe: z.strictObject({
    authenticatedHtml: z.string().min(1).max(6000),
    signedOutHtml: z.string().min(1).max(6000)
  })
})
