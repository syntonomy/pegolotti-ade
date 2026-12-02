import * as z from 'zod'
import type { PegolottiMetroInvoiceShape } from '../../shared/pegolotti-logs'

// Reject keys that could themselves carry private data, including dynamically keyed invoice maps.
const safeTerms = new Set(
  'amount billing bill content count currency customer data date document documents embedded entries entry facture factures found has id invoice invoices iso items ledger list next no num number page pages record records reference result results rows size time timestamp total transaction value'.split(
    ' '
  )
)

function isSafeKey(key: string): boolean {
  return (
    /^[A-Za-z_][A-Za-z_0-9]{0,39}$/.test(key) &&
    key
      .replace(/([a-z])([A-Z])/g, '$1_$2')
      .toLowerCase()
      .split('_')
      .filter(Boolean)
      .every((term) => safeTerms.has(term) || /^v[0-9]{1,2}$/.test(term)) &&
    /[a-z]/i.test(key)
  )
}

const fieldType = z.enum(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'])
const shapeLimit = 32
const depthLimit = 4
const shapeSchema = z
  .array(
    z.strictObject({
      path: z
        .array(z.string().refine((step) => step === '[]' || isSafeKey(step)))
        .min(1)
        .max(depthLimit),
      type: fieldType
    })
  )
  .min(1)
  .max(shapeLimit)

export function validateMetroInvoiceShape(value: unknown): PegolottiMetroInvoiceShape | undefined {
  const result = shapeSchema.safeParse(value)
  return result.success ? result.data : undefined
}

export function describeMetroInvoiceShape(value: unknown): PegolottiMetroInvoiceShape | undefined {
  const fields: PegolottiMetroInvoiceShape = []
  function visit(item: unknown, path: string[]): void {
    if (fields.length >= shapeLimit || path.length > depthLimit) {
      return
    }
    const type =
      item === null
        ? 'null'
        : Array.isArray(item)
          ? 'array'
          : typeof item === 'number' && Number.isInteger(item)
            ? 'integer'
            : typeof item
    const parsed = fieldType.safeParse(type)
    if (path.length && parsed.success) {
      fields.push({ path, type: parsed.data })
    }
    if (Array.isArray(item)) {
      if (item.length) {
        visit(item[0], [...path, '[]'])
      }
    } else if (item !== null && typeof item === 'object') {
      for (const key of Object.keys(item).filter(isSafeKey).sort()) {
        visit((item as Record<string, unknown>)[key], [...path, key])
      }
    }
  }
  visit(value, [])
  return fields.length ? fields : undefined
}
