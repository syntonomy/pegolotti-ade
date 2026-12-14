import * as z from 'zod'
import { pegolottiConnectorIdentity as connectorIdentity } from './pegolotti-connector-identity'
import { route, parameter } from './pegolotti-connector-routes'
import { pegolottiInvoiceLayoutSchema } from './pegolotti-connector-invoice-layout'

export const pegolottiEasyCmdSupplierManifestSchema = z.strictObject({
  version: z.literal(4),
  protocol: z.literal('easycmd'),
  ...connectorIdentity,
  orderDraft: z.literal(true).optional(),
  invoiceLayout: pegolottiInvoiceLayoutSchema.optional(),
  documents: z
    .strictObject({
      orderDetails: z.literal(true).optional(),
      invoices: z
        .strictObject({
          listPath: route,
          pdfPath: route,
          idParameter: parameter
        })
        .optional(),
      invoiceChannel: z.enum(['no-section-found', 'links-without-pdf']).optional()
    })
    .optional()
})

export type PegolottiEasyCmdSupplierManifest = z.infer<
  typeof pegolottiEasyCmdSupplierManifestSchema
>
export type PegolottiEasyCmdInvoiceSource = NonNullable<
  NonNullable<PegolottiEasyCmdSupplierManifest['documents']>['invoices']
>
