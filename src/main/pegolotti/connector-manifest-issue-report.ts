import * as z from 'zod'
import { pegolottiInvoiceLayoutSchema } from '../../shared/pegolotti-connector-invoice-layout'

export type ConnectorManifestIssue = {
  path: (string | number)[]
  code: string
  message: string
}

type SchemaIssue = {
  path: PropertyKey[]
  code: string
  message: string
  minimum?: unknown
  maximum?: unknown
  expected?: unknown
  values?: unknown
  format?: unknown
  pattern?: unknown
  divisor?: unknown
}

function schemaKeys(schema: z.core.$ZodType, keys = new Set<string>()): Set<string> {
  if (schema instanceof z.ZodObject) {
    for (const [key, value] of Object.entries(schema.shape)) {
      keys.add(key)
      schemaKeys(value, keys)
    }
  } else if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) {
    schemaKeys(schema.unwrap(), keys)
  } else if (schema instanceof z.ZodArray) {
    schemaKeys(schema.element, keys)
  } else if (schema instanceof z.ZodUnion) {
    for (const option of schema.options) {
      schemaKeys(option, keys)
    }
  }
  return keys
}

const diagnosticFields = schemaKeys(
  pegolottiInvoiceLayoutSchema,
  new Set([
    'version',
    'mode',
    'catalogueCoverage',
    'name',
    'origin',
    'loginPath',
    'routes',
    'account',
    'catalogue',
    'orders',
    'invoices',
    'invoicePdf',
    'invoiceLayout',
    'invoiceTexts',
    'cart',
    'cartMutation',
    'invoiceImport',
    'promotions',
    'dispatchOffer',
    'orderSource',
    'prestashopDocuments',
    'prestashopAccount',
    'prestashopCatalogue',
    'indexPath',
    'categoryPaths',
    'catalogueCursor',
    'invoiceId',
    'responses',
    'htmlJson',
    'htmlDom',
    'renderedNetwork',
    'cartVariants',
    'cartWrites',
    'prestashopCart',
    'orderEntry',
    'checkout',
    'recipe',
    'catalogueFirst',
    'catalogueNext',
    'writes',
    'promotionChecks',
    'dispatchOffers',
    'portalPreview',
    'programs',
    'source',
    'reads',
    'path',
    'queryParameters',
    'cartChange',
    'orderConditions',
    'programReads',
    'body',
    'contentType',
    'status',
    'orderRequirements',
    'deliveryTerms',
    'minQuantity',
    'quantityStep',
    'imageUrl',
    'stockEvidence'
  ])
)

const constraint = (value: unknown): string | undefined =>
  typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean'
    ? String(value)
    : typeof value === 'string'
      ? value.slice(0, 80)
      : undefined

// Only the schema's own constraint is named: the agent's input value is never echoed.
function schemaIssueMessage(issue: SchemaIssue): string {
  const values = Array.isArray(issue.values)
    ? issue.values.slice(0, 12).map(constraint).filter(Boolean).join('|')
    : undefined
  const details = [
    ['min', constraint(issue.minimum)],
    ['max', constraint(issue.maximum)],
    ['expected', constraint(issue.expected)],
    ['values', values],
    ['format', constraint(issue.format)],
    [
      'pattern',
      issue.pattern instanceof RegExp ? String(issue.pattern) : constraint(issue.pattern)
    ],
    ['multipleOf', constraint(issue.divisor)]
  ].flatMap(([name, value]) => (value ? [`${name} ${value}`] : []))
  return [issue.code, ...details].join(' ').slice(0, 240)
}

export function connectorManifestIssues(issues: readonly SchemaIssue[]): ConnectorManifestIssue[] {
  return issues.slice(0, 16).map((issue) => ({
    path: issue.path
      .slice(0, 8)
      .map((part) =>
        typeof part === 'number'
          ? part
          : typeof part === 'string' && diagnosticFields.has(part)
            ? part
            : '*'
      ),
    code: issue.code,
    message: issue.code === 'custom' ? issue.message.slice(0, 240) : schemaIssueMessage(issue)
  }))
}
