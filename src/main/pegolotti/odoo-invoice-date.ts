import { attribute, elements, textContent, type parseHtml } from './odoo-html'

type HtmlElement = ReturnType<typeof elements>[number]

function dateValue(value: string, monthFirst: boolean): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:T[\d:.]+(?:Z|[+-][\d:]+)?)?$/.exec(value.trim())
  const local = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value.trim())
  if (!iso && !local) {
    return null
  }
  const year = iso?.[1] ?? local?.[3]
  const month = iso?.[2] ?? local?.[monthFirst ? 1 : 2]
  const day = iso?.[3] ?? local?.[monthFirst ? 2 : 1]
  const stamp = `${year}-${month?.padStart(2, '0')}-${day?.padStart(2, '0')}`
  const date = new Date(`${stamp}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(`${stamp}T`)
    ? stamp
    : null
}

export function elementDate(node: HtmlElement, monthFirst: boolean): string | null {
  const field = elements(node, (child) => child.tagName === 'time')[0] ?? node
  const encoded = attribute(field, 'datetime') ?? attribute(field, 'content')
  return dateValue(encoded ?? textContent(field), monthFirst)
}

export function isUSDate(root: ReturnType<typeof parseHtml>): boolean {
  const page = elements(root, (node) => node.tagName === 'html')[0]
  return page ? /^en[-_]us$/i.test(attribute(page, 'lang') || '') : false
}
