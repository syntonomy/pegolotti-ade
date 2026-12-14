import * as z from 'zod'
import type { PegolottiResponseShape } from '../../shared/pegolotti-logs'

// Reject keys that could themselves carry private data, including dynamically keyed maps.
const safeTerms = new Set(
  'amount billing bill brand category content count currency cursor customer data date document documents ean embedded entries entry facture factures found gtin has id invoice invoices iso items label ledger line lines list next no num number order orders pack page pages price prices product products promotion quantity record records reference result results rows size sku status stock tax time timestamp title total transaction unit value variant variants vat'.split(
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

export function validateResponseShape(value: unknown): PegolottiResponseShape | undefined {
  const result = shapeSchema.safeParse(value)
  return result.success ? result.data : undefined
}

export function describeResponseShape(value: unknown): PegolottiResponseShape | undefined {
  const fields: PegolottiResponseShape = []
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
