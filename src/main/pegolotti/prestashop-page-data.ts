import type { Root } from 'hast'
import { elements, rawText } from './supplier-html'

const pageStateAssignment = /(?:^|[;\r\n])\s*(?:var|let|const)\s+prestashop\s*=\s*\{/
const maximumStateScriptBytes = 2 * 1024 * 1024

function parseObject(script: string, offset: number): Record<string, unknown> | null {
  let depth = 0
  let quoted = false
  let escaped = false
  for (let index = offset; index < script.length; index++) {
    const character = script[index]
    if (quoted) {
      if (escaped) {
        escaped = false
      } else if (character === '\\') {
        escaped = true
      } else if (character === '"') {
        quoted = false
      }
    } else if (character === '"') {
      quoted = true
    } else if (character === '{') {
      depth++
    } else if (character === '}' && --depth === 0) {
      try {
        return JSON.parse(script.slice(offset, index + 1)) as Record<string, unknown>
      } catch {
        return null
      }
    }
  }
  return null
}

export function readPrestaShopPageData(document: Root): Record<string, unknown> | null {
  let state: Record<string, unknown> | null = null
  for (const node of elements(document, (candidate) => candidate.tagName === 'script')) {
    const script = rawText(node)
    if (script.length > maximumStateScriptBytes) {
      continue
    }
    const assignment = pageStateAssignment.exec(script)
    if (assignment) {
      if (state) {
        return null
      }
      state = parseObject(script, assignment.index + assignment[0].length - 1)
      if (!state) {
        return null
      }
    }
  }
  return state
}

/** PrestaShop shows every shop price with or without tax following the customer's group. */
export function prestaShopDisplayedTaxBasis(
  state: Record<string, unknown> | null
): 'HT' | 'TTC' | undefined {
  const configuration = state?.configuration
  const included =
    configuration !== null && typeof configuration === 'object' && !Array.isArray(configuration)
      ? Reflect.get(configuration, 'display_prices_tax_incl')
      : undefined
  return typeof included === 'boolean' ? (included ? 'TTC' : 'HT') : undefined
}
