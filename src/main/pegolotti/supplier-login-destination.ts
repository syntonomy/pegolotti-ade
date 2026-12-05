import type { Element, Root, RootContent } from 'hast'
import { attribute, parseHtml, textContent } from './supplier-html'
import { isConnectorSignInPath } from './connector-portal-route-policy'
import {
  supplierLoginDestinationPath,
  supplierLoginInitialUrl
} from './supplier-login-destination-address'
import type { SupplierLoginDestinationStore } from './database-worker/supplier-login-destination-client'

export type SupplierLoginDestinationResolution =
  | { status: 'verified' | 'discovered'; url: string; path: string }
  | { status: 'unavailable' | 'ambiguous' | 'unsupported'; url: string }
const loginLabel =
  /(?:\b(?:log[ -]?in|sign[ -]?in|my account|mon compte|espace client|se connecter)\b|connexion)/i

export function supplierLoginLinkTarget(href: string, label: string, base: string): URL | null {
  const target = URL.parse(href, base)
  return target && (loginLabel.test(label) || isConnectorSignInPath(target.pathname))
    ? target
    : null
}

function stableLoginRedirect(value: string, origin: string): string | null {
  const target = URL.parse(value)
  if (
    !target ||
    target.origin !== origin ||
    target.hash ||
    !isConnectorSignInPath(target.pathname) ||
    target.searchParams.size !== 1 ||
    !target.searchParams.has('back') ||
    !supplierLoginDestinationPath(target.searchParams.get('back') ?? '', origin)
  ) {
    return null
  }
  target.search = ''
  return supplierLoginDestinationPath(target.href, origin) ? target.href : null
}

export function supplierLoginElements(root: Root | Element): Element[] {
  const result: Element[] = []
  const stack: (Root | RootContent)[] = [root]
  while (stack.length) {
    const node = stack.pop()!
    if (node.type === 'element') {
      if (
        /^(?:script|style|template|noscript)$/.test(node.tagName) ||
        node.properties.hidden === true ||
        attribute(node, 'aria-hidden') === 'true' ||
        /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(
          attribute(node, 'style') ?? ''
        )
      ) {
        continue
      }
      result.push(node)
    }
    if ('children' in node) {
      stack.push(...node.children)
    }
  }
  return result
}
export function supplierLoginDocument(html: string, url: string, origin: string) {
  if (Buffer.byteLength(html) > 1024 * 1024) {
    throw new Error('Le document de connexion dépasse la taille prise en charge.')
  }
  const nodes = supplierLoginElements(parseHtml(html))
  const secret = nodes
    .filter((node) => node.tagName === 'form')
    .some((form) =>
      supplierLoginElements(form).some(
        (node) =>
          node.tagName === 'input' &&
          (attribute(node, 'type')?.toLowerCase() === 'password' ||
            attribute(node, 'autocomplete')?.toLowerCase() === 'one-time-code')
      )
    )
  const candidates = new Set<string>()
  let unsupported = false
  for (const node of nodes) {
    const href =
      node.tagName === 'a'
        ? attribute(node, 'href')
        : node.tagName === 'form' && /^(?:get)?$/i.test(attribute(node, 'method') ?? '')
          ? attribute(node, 'action')
          : null
    const label =
      textContent(node) || attribute(node, 'aria-label') || attribute(node, 'title') || ''
    const target = href && supplierLoginLinkTarget(href, label, url)
    if (!target) {
      continue
    }
    const path = supplierLoginDestinationPath(target.href, origin)
    if (path) {
      candidates.add(path)
    } else {
      unsupported = true
    }
    if (candidates.size > 4) {
      break
    }
  }
  return { secret, candidates: [...candidates], unsupported }
}

export async function resolveSupplierLoginDestination({
  origin,
  initialUrl,
  readPage,
  store,
  isCurrent,
  signal
}: {
  origin: string
  initialUrl: string
  readPage: (
    url: string,
    onRejectedRedirect?: (url: string) => void
  ) => Promise<{ url: string; html: string }>
  store: Pick<SupplierLoginDestinationStore, 'readLoginDestination'>
  isCurrent: () => boolean
  signal?: AbortSignal
}): Promise<SupplierLoginDestinationResolution> {
  const current = () => isCurrent() && !signal?.aborted
  const fallback = {
    status: 'unavailable' as const,
    url: supplierLoginInitialUrl(initialUrl, origin)
  }
  let remainingPages = 4
  let exhausted = false
  const read = async (url: string) => {
    let stable: string | null = null
    const request = async (target: string) => {
      if (remainingPages === 0) {
        exhausted = true
        throw new Error('Le nombre de pages de connexion prises en charge est atteint.')
      }
      remainingPages--
      return await readPage(target, (redirect) => {
        stable ??= stableLoginRedirect(redirect, origin)
      })
    }
    try {
      return await request(url)
    } catch (error) {
      if (!stable || !current()) {
        throw error
      }
      return await request(stable)
    }
  }
  if (!current()) {
    return fallback
  }
  const saved = await store.readLoginDestination(origin).catch(() => null)
  if (!current()) {
    return fallback
  }
  if (saved && supplierLoginDestinationPath(saved.path, origin) === saved.path) {
    try {
      const page = await read(new URL(saved.path, origin).href)
      if (!current()) {
        return fallback
      }
      const path = supplierLoginDestinationPath(page.url, origin)
      if (path && supplierLoginDocument(page.html, page.url, origin).secret) {
        return {
          status: path === saved.path ? 'verified' : 'discovered',
          path,
          url: new URL(path, origin).href
        }
      }
    } catch {
      if (!current()) {
        return fallback
      }
    }
  }
  const firstPath = supplierLoginDestinationPath(initialUrl, origin)
  if (!firstPath) {
    return { status: 'unsupported', url: fallback.url }
  }
  try {
    const page = await read(initialUrl)
    if (!current()) {
      return fallback
    }
    const path = supplierLoginDestinationPath(page.url, origin)
    if (!path) {
      return { status: 'unsupported', url: fallback.url }
    }
    const observed = supplierLoginDocument(page.html, page.url, origin)
    if (observed.candidates.length > 4) {
      return { status: 'ambiguous', url: fallback.url }
    }
    const found = new Set<string>()
    for (const candidate of observed.candidates) {
      if (!current()) {
        return fallback
      }
      try {
        const login = await read(new URL(candidate, origin).href)
        if (!current()) {
          return fallback
        }
        const verifiedPath = supplierLoginDestinationPath(login.url, origin)
        if (verifiedPath && supplierLoginDocument(login.html, login.url, origin).secret) {
          found.add(verifiedPath)
        }
      } catch {
        if (!current()) {
          return fallback
        }
      }
    }
    if (found.size > 1 || exhausted) {
      return { status: 'ambiguous', url: fallback.url }
    }
    const [selected] = found
    return selected
      ? { status: 'discovered', path: selected, url: new URL(selected, origin).href }
      : observed.secret
        ? { status: 'discovered', path, url: new URL(path, origin).href }
        : { status: observed.unsupported ? 'unsupported' : 'unavailable', url: fallback.url }
  } catch {
    return fallback
  }
}
