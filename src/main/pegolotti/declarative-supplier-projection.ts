import type { Element, Root } from 'hast'
import type {
  ConnectorHtmlSelector,
  ConnectorProjection
} from '../../shared/pegolotti-connector-projection'
import { attribute, elements, hasClass, parseEuroCents, textContent } from './supplier-html'

type Field = Extract<ConnectorProjection, { kind: 'get' | 'element' }>

function isRecord(input: unknown): input is Record<string, unknown> {
  return typeof input === 'object' && input !== null
}

function ownPath(input: unknown, path: string[]): unknown {
  return path.reduce<unknown>(
    (value, key) => (isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined),
    input
  )
}

function isoDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 48) {
    return undefined
  }
  const input = value.trim()
  const iso = /^(\d{4}-\d\d-\d\d)(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?)?$/.exec(
    input
  )?.[1]
  const french = /^(\d\d)[/.-](\d\d)[/.-](\d{4})$/.exec(input)
  return iso ?? (french ? `${french[3]}-${french[2]}-${french[1]}` : undefined)
}

function convert(value: unknown, field: Field): unknown {
  if (field.values) {
    const key = ['string', 'number', 'boolean'].includes(typeof value) ? String(value) : null
    return key !== null && Object.hasOwn(field.values, key) ? field.values[key] : field.fallback
  }
  if (value === undefined || (value === null && field.fallback !== undefined)) {
    return field.fallback
  }
  if (value === null || !field.convert) {
    return value
  }
  switch (field.convert) {
    case 'string':
      return typeof value === 'string' || typeof value === 'number' ? String(value) : field.fallback
    case 'number': {
      const source = typeof value === 'string' && value.length <= 48 ? value.trim() : null
      const parsed =
        source !== null && /^[-+]?\d+(?:[.,]\d+)?$/.test(source)
          ? Number(source.replace(',', '.'))
          : value
      return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : field.fallback
    }
    case 'euro-cents':
      return (
        (typeof value === 'number' || (typeof value === 'string' && value.length <= 128)
          ? parseEuroCents(String(value))
          : null) ?? field.fallback
      )
    case 'iso-date':
      return isoDate(value) ?? field.fallback
  }
}

function isHtmlRoot(input: unknown): input is Root | Element {
  return (
    isRecord(input) &&
    (input.type === 'root' || input.type === 'element') &&
    Array.isArray(input.children)
  )
}

function htmlMatches(input: unknown, selector: ConnectorHtmlSelector, includeRoot: boolean) {
  if (!isHtmlRoot(input)) {
    throw new Error('Une sélection HTML a été utilisée en dehors du document.')
  }
  return elements(
    input,
    (node) =>
      (includeRoot || node !== input) &&
      (!selector.tag || node.tagName === selector.tag) &&
      (!selector.id || attribute(node, 'id') === selector.id) &&
      (!selector.className || hasClass(node, selector.className)) &&
      (!selector.hasAttribute || attribute(node, selector.hasAttribute) !== null)
  )
}

function readElement(input: unknown, field: Extract<Field, { kind: 'element' }>): unknown {
  if (!isHtmlRoot(input)) {
    throw new Error('Une lecture HTML a été utilisée en dehors du document.')
  }
  const matches = field.selector
    ? htmlMatches(input, field.selector, true)
    : input.type === 'element'
      ? [input]
      : []
  if (field.take === 'exists') {
    return matches.length > 0
  }
  if (matches.length > 1) {
    throw new Error('La sélection HTML désigne plusieurs valeurs.')
  }
  const match = matches[0]
  if (!match) {
    return undefined
  }
  const value = field.attribute
    ? (attribute(match, field.attribute) ?? undefined)
    : textContent(match)
  if (!field.jsonPath) {
    return value
  }
  if (!value || value.length > 256 * 1024) {
    return undefined
  }
  try {
    return ownPath(JSON.parse(value), field.jsonPath)
  } catch {
    return undefined
  }
}

export function projectConnectorResponse(input: unknown, definition: ConnectorProjection): unknown {
  let remaining = 100_000
  const project = (value: unknown, expression: ConnectorProjection): unknown => {
    if (--remaining < 0) {
      throw new Error('La réponse projetée dépasse la limite de traitement.')
    }
    switch (expression.kind) {
      case 'literal':
        return expression.value
      case 'get':
        return convert(ownPath(value, expression.path), expression)
      case 'element':
        return convert(readElement(value, expression), expression)
      case 'record': {
        const source = expression.path ? ownPath(value, expression.path) : value
        return Object.fromEntries(
          Object.entries(expression.fields).map(([key, field]) => [key, project(source, field)])
        )
      }
      case 'list': {
        const source =
          'path' in expression
            ? ownPath(value, expression.path)
            : htmlMatches(value, expression.selector, false)
        if (!Array.isArray(source) || source.length > 10_000) {
          throw new Error('La liste publiée par le portail est indisponible ou trop longue.')
        }
        return source.map((row) => project(row, expression.item))
      }
    }
  }
  return project(input, definition)
}
