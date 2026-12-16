import type { Element, Root, RootContent } from 'hast'
import { fromHtmlIsomorphic } from 'hast-util-from-html-isomorphic'

export function parseHtml(html: string): Root {
  try {
    return fromHtmlIsomorphic(html)
  } catch (error) {
    // The parser recurses per nesting level: a page nested past the stack is unreadable, not a crash.
    throw error instanceof RangeError
      ? new Error('Le document HTML est trop imbriqué pour être lu.')
      : error
  }
}

export function elements(
  root: Root | RootContent,
  predicate: (node: Element) => boolean
): Element[] {
  const result: Element[] = []
  const stack: (Root | RootContent)[] = [root]
  while (stack.length) {
    const node = stack.pop()!
    if (node.type === 'element' && predicate(node)) {
      result.push(node)
    }
    if ('children' in node) {
      for (let index = node.children.length - 1; index >= 0; index--) {
        stack.push(node.children[index]!)
      }
    }
  }
  return result
}

export function hasClass(node: Element, name: string): boolean {
  return Array.isArray(node.properties.className) && node.properties.className.includes(name)
}

export function attribute(node: Element, key: string): string | null {
  const aliases: Record<string, string> = { datetime: 'dateTime', itemprop: 'itemProp' }
  const property =
    aliases[key] ?? key.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase())
  const value = node.properties[key] ?? node.properties[property]
  if (Array.isArray(value)) {
    return value.join(' ')
  }
  return typeof value === 'string' || typeof value === 'number' ? String(value) : null
}

export function rawText(node: Root | RootContent): string {
  if (node.type === 'text') {
    return node.value
  }
  return 'children' in node ? node.children.map(rawText).join('') : ''
}

export function textContent(node: Root | RootContent): string {
  return rawText(node).replace(/\s+/g, ' ').trim()
}

export function parseEuroCents(text: string): number | null {
  const value = text
    .replace(/(?:€|\bEUR\b)/gi, '')
    .replace(/\s/g, '')
    .replace(/^−/, '-')
  const format = /^(-?)(\d+|\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?$/
  const standard = /^(-?)(\d+)(?:\.(\d{1,2}))?$/
  const parts = standard.exec(value) ?? format.exec(value)
  if (!parts) {
    return null
  }
  const cents = Number(parts[2]!.replace(/\./g, '')) * 100 + Number((parts[3] ?? '').padEnd(2, '0'))
  return Number.isSafeInteger(cents) ? (parts[1] === '-' ? -cents : cents) : null
}
