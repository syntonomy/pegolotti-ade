import type { Element } from 'hast'
import { pegolottiConnectorCheckoutSchema } from '../../shared/pegolotti-connector-checkout'
import { attribute } from './supplier-html'

export function readSupplierOrderCheckoutPath(
  nodes: Element[],
  source: URL,
  readLabel: (node: Element) => string
): string | undefined {
  const paths = new Set<string>()
  for (const node of nodes) {
    if (node.tagName !== 'a' || Object.keys(node.properties).some((key) => /^on/i.test(key))) {
      continue
    }
    const label = readLabel(node).replace(/\s+/gu, ' ').trim()
    if (
      !/^(?:commander|passer\s+(?:(?:la|ma|une|votre)\s+)?commande|continuer\s+(?:(?:la|ma|votre)\s+)?commande|checkout|(?:proceed|continue)(?:\s+to)?\s+checkout)$/iu.test(
        label
      )
    ) {
      continue
    }
    const method = attribute(node, 'data-method') ?? attribute(node, 'data-turbo-method')
    if (method && !/^get$/iu.test(method)) {
      continue
    }
    const target = URL.parse(attribute(node, 'href') ?? '', source.href)
    if (
      !target ||
      target.origin !== source.origin ||
      target.username ||
      target.password ||
      target.search ||
      target.hash ||
      target.pathname === source.pathname
    ) {
      continue
    }
    if (
      pegolottiConnectorCheckoutSchema.safeParse({
        state: 'supported',
        reviewPath: target.pathname
      }).success
    ) {
      paths.add(target.pathname)
    }
  }
  return paths.size === 1 ? [...paths][0] : undefined
}
