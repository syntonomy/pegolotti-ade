import type { WebContents } from 'electron'
import { z } from 'zod'
import { attribute, elements, parseHtml, textContent } from './supplier-html'
import { describeConnectorPortalStructure } from './connector-portal-structure'
import { supplierObservationText } from './supplier-portal-observation-data'
import { SUPPLIER_PORTAL_DOM_WORLD_ID } from './supplier-portal-dom-world'
import { SUPPLIER_RENDERED_DOCUMENT_SCRIPT } from '../../shared/pegolotti-supplier-rendered-document-script'
import { readSupplierOrderConditions } from './supplier-order-condition-reader'

const snapshot = z.strictObject({
  url: z.string().max(4096),
  title: z.string().max(512),
  markup: z.string().max(128 * 1024),
  links: z
    .array(z.strictObject({ href: z.string().max(4096), label: z.string().max(300) }))
    .max(128),
  challenge: z.boolean(),
  truncated: z.boolean()
})
async function readSupplierRenderedSnapshot(
  contents: Pick<WebContents, 'executeJavaScriptInIsolatedWorld'>
) {
  return snapshot.parse(
    await contents.executeJavaScriptInIsolatedWorld(SUPPLIER_PORTAL_DOM_WORLD_ID, [
      { code: SUPPLIER_RENDERED_DOCUMENT_SCRIPT }
    ])
  )
}

export async function readSupplierRenderedMarkup(
  contents: Pick<WebContents, 'executeJavaScriptInIsolatedWorld'>
): Promise<string> {
  const value = await readSupplierRenderedSnapshot(contents)
  if (value.challenge || value.truncated) {
    throw new Error('Le document rendu du fournisseur est incomplet ou déconnecté.')
  }
  return value.markup
}

export async function readSupplierRenderedDocument(
  contents: Pick<WebContents, 'executeJavaScriptInIsolatedWorld'>
) {
  const value = await readSupplierRenderedSnapshot(contents)
  const document = parseHtml(value.markup)
  const nodes = elements(document, () => true)
  const links = value.links.map(({ href, label }) => ({
    href,
    label: supplierObservationText(label, 160)
  }))
  const searches = elements(document, (node) => node.tagName === 'form')
    .slice(0, 12)
    .flatMap((form) => {
      if (!/^(get)?$/i.test(attribute(form, 'method') ?? '')) {
        return []
      }
      return elements(form, (node) => node.tagName === 'input').flatMap((node) => {
        const name = attribute(node, 'name')
        const type = attribute(node, 'type')?.toLowerCase() ?? 'text'
        if (
          !name ||
          !/^[a-z][a-z0-9_-]{0,40}$/i.test(name) ||
          /password|token|secret|cookie|session|csrf|nonce|otp/i.test(name) ||
          !(
            type === 'search' ||
            (type === 'text' && /^(q|query|search|searchterm|term|keyword|recherche)$/i.test(name))
          )
        ) {
          return []
        }
        return [
          {
            action: attribute(form, 'action') ?? '',
            name,
            label: supplierObservationText(attribute(node, 'aria-label') ?? name)
          }
        ]
      })
    })
  const structure = nodes
    .flatMap((node) => {
      const selector = describeConnectorPortalStructure(node)
      return selector
        ? [
            {
              selector: supplierObservationText(selector),
              text: supplierObservationText(textContent(node), 160)
            }
          ]
        : []
    })
    .slice(0, 80)
  const source = new URL(value.url)
  source.search = ''
  source.hash = ''
  const order = value.challenge
    ? undefined
    : readSupplierOrderConditions(value.markup, source.href, {
        lines: []
      })
  return {
    url: value.url,
    challenge: value.challenge,
    truncated: value.truncated,
    title: supplierObservationText(value.title),
    text: supplierObservationText(textContent(document), 6000),
    ...(order && {
      orderRequirements: order.requirements,
      orderConditions: order.conditions.map((condition) => ({
        ...condition,
        ...(condition.message && { message: supplierObservationText(condition.message, 2000) })
      })),
      checkoutPath: order.checkoutPath
    }),
    structure,
    links,
    searches
  }
}
