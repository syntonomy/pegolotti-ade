import { toHtml } from 'hast-util-to-html'
import { connectorHtmlSelectorSchema } from '../../shared/pegolotti-connector-projection'
import { attribute, elements, hasClass, parseHtml, rawText, textContent } from './supplier-html'

export function selectConnectorProgramHtml(html: string, value: unknown) {
  const selector = connectorHtmlSelectorSchema.parse(value)
  if (Buffer.byteLength(html) > 8 * 1024 * 1024) {
    throw new Error('program-html-limit')
  }
  const matches = elements(
    parseHtml(html),
    (node) =>
      (!selector.tag || node.tagName === selector.tag) &&
      (!selector.id || attribute(node, 'id') === selector.id) &&
      (!selector.className || hasClass(node, selector.className)) &&
      (!selector.hasAttribute || attribute(node, selector.hasAttribute) !== null)
  )
  if (matches.length > 10000) {
    throw new Error('program-html-limit')
  }
  return matches.map((node) => ({
    text: textContent(node),
    rawText: rawText(node),
    attributes: Object.fromEntries(
      Object.keys(node.properties).map((key) => {
        const name =
          key === 'className' ? 'class' : key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
        return [name, attribute(node, key)]
      })
    ),
    html: toHtml(node)
  }))
}
