import type { WebContents } from 'electron'
import { z } from 'zod'
import { attribute, elements, parseHtml, textContent } from './supplier-html'
import { describeConnectorPortalStructure } from './connector-portal-structure'
import { supplierObservationText } from './supplier-portal-observation-data'
import { SUPPLIER_PORTAL_DOM_WORLD_ID } from './supplier-portal-dom-world'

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
const script = `(() => {
  const visible = (node) => node.getClientRects().length > 0 &&
    getComputedStyle(node).visibility !== 'hidden' && getComputedStyle(node).display !== 'none';
  const challenge = [...document.querySelectorAll('input[type="password"],input[autocomplete="one-time-code"]')].some(visible);
  const links = [...document.querySelectorAll('a[href]')].filter(visible).slice(0,128).map(node => ({
    href: (node.getAttribute('href') || '').slice(0,4096),
    label: (node.textContent || node.getAttribute('aria-label') || '').replace(/\\s+/g,' ').trim().slice(0,300)
  }));
  const root = document.documentElement;
  const copy = root.cloneNode(true);
  const source = [root, ...root.querySelectorAll('*')];
  const copies = [copy, ...copy.querySelectorAll('*')];
  for (let index = copies.length - 1; index >= 0; index--) {
    const node = copies[index];
    if (index > 5000 || !visible(source[index]) ||
        /^(SCRIPT|STYLE|TEXTAREA|SELECT|TEMPLATE|NOSCRIPT|IFRAME|OBJECT|EMBED|META|LINK)$/.test(node.tagName) ||
        (node.tagName === 'INPUT' && /^(password|hidden)$/i.test(node.getAttribute('type') || ''))) {
      node.remove(); continue;
    }
    for (const attr of [...node.attributes]) {
      if (!/^(id|class|role|itemprop|href|action|method|type|name|title|aria-label)$/.test(attr.name)) node.removeAttribute(attr.name);
    }
  }
  const markup = copy.outerHTML;
  return { url: location.href.slice(0, 4096), title: document.title.slice(0, 512), markup: markup.slice(0, 131072), links, challenge, truncated: source.length > 5000 || markup.length > 131072 };
})()`

export async function readSupplierRenderedDocument(
  contents: Pick<WebContents, 'executeJavaScriptInIsolatedWorld'>
) {
  const value = snapshot.parse(
    await contents.executeJavaScriptInIsolatedWorld(SUPPLIER_PORTAL_DOM_WORLD_ID, [
      { code: script }
    ])
  )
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
  return {
    url: value.url,
    challenge: value.challenge,
    truncated: value.truncated,
    title: supplierObservationText(value.title),
    text: supplierObservationText(textContent(document), 6000),
    structure,
    links,
    searches
  }
}
