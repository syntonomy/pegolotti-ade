import * as z from 'zod'

export const pegolottiInvoiceLayoutRoles = [
  'reference',
  'name',
  'quantity',
  'billingUnit',
  'unitPrice',
  'total',
  'vatRate',
  'gtin',
  'printedPackQuantity',
  'ignore'
] as const
export type PegolottiInvoiceLayoutRole = (typeof pegolottiInvoiceLayoutRoles)[number]

export const pegolottiInvoiceLabelRoles: readonly PegolottiInvoiceLayoutRole[] = [
  'reference',
  'name',
  'gtin'
]

// Printed text only: the engine escapes it, so the agent never writes a pattern.
const label = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\r\n|]+$/u)
const labels = z.array(label).min(1).max(6)
const headerCells = z.array(label).min(2).max(16)

export const pegolottiInvoiceLayoutSchema = z
  .strictObject({
    revision: z.int().min(1).max(100_000),
    // A list covers reports printed with a typo or another legal form of the issuer's name.
    issuer: z.union([label.min(2), z.array(label.min(2)).min(1).max(6)]),
    headings: z.strictObject({ invoice: labels, creditNote: labels.optional() }),
    numberLabel: labels.optional(),
    dateLabel: labels,
    orderReferenceLabel: labels.optional(),
    totals: z.strictObject({ ht: labels, ttc: labels, merchandise: labels.optional() }),
    lines: z.strictObject({
      // A list of headers covers report editions that print the same columns in another language.
      header: z.union([headerCells, z.array(headerCells).min(1).max(6)]),
      columns: z.array(z.enum(pegolottiInvoiceLayoutRoles)).min(3).max(16),
      rowShape: z.enum(['single-line', 'label-then-amounts']),
      billingUnitLabel: labels.optional(),
      end: z.array(label).max(8),
      taxBasis: z.enum(['HT', 'TTC', 'proved-by-subtotal'])
    })
  })
  .superRefine(({ lines: { columns, rowShape } }, context) => {
    const count = (role: PegolottiInvoiceLayoutRole) => columns.filter((c) => c === role).length
    const labelCount = columns.findIndex((role) => !pegolottiInvoiceLabelRoles.includes(role))
    if (
      count('quantity') !== 1 ||
      count('total') !== 1 ||
      count('reference') + count('name') === 0 ||
      pegolottiInvoiceLayoutRoles.some((role) => role !== 'ignore' && count(role) > 1) ||
      columns[0] === 'billingUnit' ||
      (rowShape === 'label-then-amounts' &&
        (labelCount < 1 ||
          columns.slice(labelCount).some((role) => pegolottiInvoiceLabelRoles.includes(role))))
    ) {
      context.addIssue({
        code: 'custom',
        path: ['lines', 'columns'],
        message:
          'Les colonnes déclarent une quantité, un total et une désignation ou référence, chacune une seule fois.'
      })
    }
  })

export type PegolottiInvoiceLayout = z.infer<typeof pegolottiInvoiceLayoutSchema>
type InvoiceLayoutHeader = PegolottiInvoiceLayout['lines']['header']

const isHeaderList = (header: InvoiceLayoutHeader): header is string[][] => Array.isArray(header[0])

/** Each table header a layout recognizes, as its printed cells. */
export function invoiceLayoutHeaders(header: InvoiceLayoutHeader): string[][] {
  return isHeaderList(header) ? header : [header]
}

export function validateConnectorInvoiceLayout(
  manifest: {
    invoiceLayout?: PegolottiInvoiceLayout
    recipe?: { invoiceTexts?: readonly string[] }
  },
  context: z.RefinementCtx
): void {
  if (
    manifest.recipe &&
    Boolean(manifest.invoiceLayout) !== Boolean(manifest.recipe.invoiceTexts)
  ) {
    context.addIssue({
      code: 'custom',
      path: ['recipe', 'invoiceTexts'],
      message:
        'La recette doit inclure des textes de facture fictifs lus par la disposition déclarée.'
    })
  }
}
