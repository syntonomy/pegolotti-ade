import type { Element, Root } from 'hast'
import { prestaShopDisplayedTaxBasis, readPrestaShopPageData } from './prestashop-page-data'
import { elements, textContent } from './supplier-html'

type TaxBasis = 'HT' | 'TTC'

export function printedTaxBasis(value: string): TaxBasis | null {
  const tax = /\b(HT|TTC)\b/i.exec(value)?.[1]?.toUpperCase()
  return tax === 'HT' || tax === 'TTC' ? tax : null
}

function single(bases: Iterable<TaxBasis | null | undefined>): TaxBasis | null | 'conflict' {
  const found = new Set([...bases].filter((basis) => basis != null))
  return found.size > 1 ? 'conflict' : ([...found][0] ?? null)
}

/** The basis the order page itself declares: the shop's price display and its printed order total. */
export function prestaShopOrderPageTaxBasis(page: Root, products: Element): TaxBasis | null {
  const totals = elements(products, (node) => node.tagName === 'tfoot').flatMap((footer) =>
    elements(footer, (node) => node.tagName === 'tr')
      .map((row) =>
        elements(row, (node) => node.tagName === 'td' || node.tagName === 'th')
          .map(textContent)
          .join(' ')
      )
      .filter((text) => /^\s*total\b/i.test(text))
      .map(printedTaxBasis)
  )
  // A footer printing both an HT and a TTC total says nothing about the line prices.
  const printed = single(totals)
  const basis = single([
    prestaShopDisplayedTaxBasis(readPrestaShopPageData(page)),
    printed === 'conflict' ? null : printed
  ])
  return basis === 'conflict' ? null : basis
}

export function prestaShopLineTaxBasis(
  printed: readonly string[],
  page: TaxBasis | null
): TaxBasis | null {
  const explicit = single(printed.map(printedTaxBasis))
  if (explicit === 'conflict') {
    return null
  }
  const basis = single([explicit, page])
  return basis === 'conflict' ? null : basis
}
