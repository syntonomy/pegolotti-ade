import type { Root } from 'hast'
import { connectorObservedPath } from './connector-portal-route-policy'
import { attribute, elements } from './supplier-html'

export const maxConnectorPortalScriptBytes = 1024 * 1024
const maxScripts = 24
const maxRoutes = 48
const assignmentDistance = 400

type RequestMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'
export type ConnectorPortalScriptRoute = { path: string; method: RequestMethod | 'UNKNOWN' }

function scriptEvidencePath(value: string, base: URL, origin = base.origin): string | null {
  const target = URL.parse(value.trim(), base.href)
  if (!target || target.origin !== origin || target.username || target.password) {
    return null
  }
  target.search = ''
  target.hash = ''
  const path = connectorObservedPath(target.href, origin)
  if (
    !path ||
    path.startsWith('//') ||
    /(?:^|[/._~-])(?:token|csrf|nonce|secret|sessionid|access[_-]?key)(?:[/._~-]|$)/i.test(path) ||
    /(?:^|[/._~])(?:[a-f0-9]{20,}|[\w-]{36,}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?:[/._~]|$)/i.test(
      path
    )
  ) {
    return null
  }
  return path
}

export function describeConnectorPortalScripts(document: Root, location: URL): string[] {
  const baseElement = elements(
    document,
    (node) => node.tagName === 'base' && attribute(node, 'href') !== null
  )[0]
  const base =
    URL.parse((baseElement && attribute(baseElement, 'href')) || '', location) ?? location
  const paths = new Set<string>()
  for (const node of elements(document, (element) => element.tagName === 'script')) {
    const source = attribute(node, 'src')
    const type = attribute(node, 'type')?.trim().toLowerCase()
    if (!source || (type && !/^(?:module|(?:application|text)\/(?:java|ecma)script)$/.test(type))) {
      continue
    }
    const path = scriptEvidencePath(source, base, location.origin)
    if (path && /\.m?js$/i.test(path)) {
      paths.add(path)
      if (paths.size === maxScripts) {
        break
      }
    }
  }
  return [...paths]
}

type ScriptToken = { text: string; close?: number }
type ScriptRange = { start: number; end: number }
const closingToken: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' }
const identifier = /^[a-z_$][\w$]*$/i

function tokenizeScript(source: string): ScriptToken[] {
  const tokens: ScriptToken[] = []
  const openings: ScriptToken[] = []
  for (const match of source.matchAll(
    /\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\\r\n])*"|'(?:\\[\s\S]|[^'\\\r\n])*'|`(?:\\[\s\S]|[^`\\])*`|[a-z_$][\w$]*|[^\s]/gi
  )) {
    const value = match[0]
    if (value.startsWith('//') || value.startsWith('/*')) {
      continue
    }
    const token: ScriptToken = { text: value }
    if (Object.hasOwn(closingToken, value)) {
      openings.push(token)
    } else if (/^[)\]}]$/.test(value)) {
      const opening = openings.pop()
      if (opening && closingToken[opening.text] === value) {
        opening.close = tokens.length
      }
    }
    tokens.push(token)
  }
  return tokens
}

function literal(value: string | undefined): string | undefined {
  return value && /^(['"`])[^\\\r\n]*\1$/.test(value) && !value.includes('${')
    ? value.slice(1, -1)
    : undefined
}

function ranges(tokens: ScriptToken[], start: number, end: number): ScriptRange[] {
  const parts: ScriptRange[] = []
  let first = start
  for (let index = start; index < end; index++) {
    const token = tokens[index]!
    if (token.text === ',') {
      parts.push({ start: first, end: index })
      first = index + 1
    } else if (token.close !== undefined) {
      index = token.close
    }
  }
  if (first < end) {
    parts.push({ start: first, end })
  }
  return parts
}

function singleToken(tokens: ScriptToken[], part: ScriptRange | undefined): string | undefined {
  return part && part.end === part.start + 1 ? tokens[part.start]?.text : undefined
}

function requestMethod(value: string | undefined): ConnectorPortalScriptRoute['method'] {
  const method = value?.toUpperCase()
  switch (method) {
    case 'GET':
    case 'POST':
    case 'PUT':
    case 'PATCH':
    case 'DELETE':
    case 'HEAD':
    case 'OPTIONS':
      return method
    case undefined:
    default:
      return 'UNKNOWN'
  }
}

function requestOptions(tokens: ScriptToken[], part: ScriptRange | undefined) {
  const properties = new Map<string, string | undefined>()
  if (!part) {
    return properties
  }
  const opening = tokens[part.start]
  if (opening?.text !== '{' || opening.close !== part.end - 1) {
    return undefined
  }
  for (const { start, end } of ranges(tokens, part.start + 1, part.end - 1)) {
    const first = tokens[start]?.text
    const key = literal(first) ?? first
    if (!key || !identifier.test(key)) {
      return undefined
    }
    const value =
      tokens[start + 1]?.text === ':' ? singleToken(tokens, { start: start + 2, end }) : undefined
    properties.set(key, value)
  }
  return properties
}

function requestAt(tokens: ScriptToken[], index: number) {
  const name = tokens[index]?.text
  const receiver = tokens[index - 1]?.text === '.' ? tokens[index - 2]?.text : undefined
  const opening = tokens[index + 1]
  if (opening?.text !== '(' || opening.close === undefined) {
    return null
  }
  const isFetch = name === 'fetch' && (!receiver || /^(?:window|globalThis)$/.test(receiver))
  const isJQuery = receiver === '$' || receiver === 'jQuery'
  const isAjax = isJQuery && name === 'ajax'
  const isAxios = name === 'axios' && !receiver
  const shortcut = isJQuery
    ? /^(?:get|post|getJSON)$/.test(name ?? '')
    : receiver === 'axios' && /^(?:get|post|put|patch|delete|head|options)$/.test(name ?? '')
  if (!(isFetch || isAjax || isAxios || shortcut)) {
    return null
  }
  const [first, second] = ranges(tokens, index + 2, opening.close)
  const argument = singleToken(tokens, first)
  if (shortcut) {
    return { value: argument, method: requestMethod(name === 'getJSON' ? 'get' : name) }
  }
  const objectArgument = first && tokens[first.start]?.text === '{'
  const options = requestOptions(tokens, objectArgument ? first : second)
  const methodKey = options?.has('method')
    ? 'method'
    : isAjax && options?.has('type')
      ? 'type'
      : null
  const method = options
    ? methodKey
      ? requestMethod(literal(options.get(methodKey)))
      : 'GET'
    : 'UNKNOWN'
  return {
    value: objectArgument && !isFetch ? options?.get('url') : argument,
    method
  } as const
}

function literalRequestPath(value: string | undefined, location: URL): string | null {
  const url = literal(value)
  return url && /^[/.a-z0-9_-]/i.test(url) ? scriptEvidencePath(url, location) : null
}

export function describeConnectorPortalScriptRoutes(
  source: string,
  location: URL
): ConnectorPortalScriptRoute[] {
  if (Buffer.byteLength(source) > maxConnectorPortalScriptBytes) {
    return []
  }
  const routes = new Map<string, ConnectorPortalScriptRoute>()
  const tokens = tokenizeScript(source)
  for (let index = 0; index < tokens.length; index++) {
    const request = requestAt(tokens, index)
    if (!request?.value) {
      continue
    }
    const path = literalRequestPath(request.value, location)
    if (path) {
      routes.set(`${request.method} ${path}`, { path, method: request.method })
    } else if (identifier.test(request.value)) {
      // Nearby assignments may be on different branches, so they provide route candidates.
      for (let scan = Math.max(0, index - assignmentDistance); scan < index; scan++) {
        if (
          tokens[scan]?.text !== request.value ||
          tokens[scan - 1]?.text === '.' ||
          tokens[scan + 1]?.text !== '=' ||
          !/^(?:;|,|})$/.test(tokens[scan + 3]?.text ?? '')
        ) {
          continue
        }
        const assigned = literalRequestPath(tokens[scan + 2]?.text, location)
        if (assigned) {
          routes.set(`UNKNOWN ${assigned}`, { path: assigned, method: 'UNKNOWN' })
          if (routes.size === maxRoutes) {
            break
          }
        }
      }
    }
    if (routes.size === maxRoutes) {
      break
    }
  }
  return [...routes.values()]
}
