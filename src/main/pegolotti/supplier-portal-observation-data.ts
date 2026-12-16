import type { SupplierPortalObservedValue } from '../../shared/supplier-portal-rendered-observation'
import { redactSecretLike } from '../../shared/crash-reporting/crash-report-redaction'
import { isConnectorReadPath } from './connector-portal-route-policy'
import { attribute, elements, parseHtml, textContent } from './supplier-html'
import { describeConnectorPortalStructure } from './connector-portal-structure'

const privateKey =
  /password|passwd|secret|token|cookie|authorization|authentication|credential|csrf|nonce|session|otp|verificationcode|authcode|clientkey|apikey|accesskey|privatekey|signingkey/i
const identitySegment = /(?:^|\/)(?:oauth2?|auth|token|userinfo|session)(?:\/|$)/i

/** A path of the site's identity exchange: its bodies are never reported. */
export function isSupplierIdentityPath(path: string): boolean {
  return identitySegment.test(path)
}

export function supplierObservationResourceUrl(value: string): URL | null {
  const url = URL.parse(value)
  if (
    url?.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    url.href.length > 8192 ||
    !isConnectorReadPath(url.pathname) ||
    identitySegment.test(url.pathname) ||
    url.searchParams.size > 40
  ) {
    return null
  }
  for (const [key, data] of url.searchParams) {
    if (
      data.length > 4096 ||
      (/^(action|operation|method|command)$/i.test(key) && !isConnectorReadPath(`/${data}`))
    ) {
      return null
    }
  }
  return url
}

const secretQueryKey = /^(?:code|state|sig|signature|hmac|key|pwd)$|key$/i
// Paging values are protocol data, not secrets, whatever their name.
const pagingKey =
  /^(?:next|prev|previous)?(?:page|pagination|paging|continuation|cursor|scroll|sync|skip)(?:token|cursor)?$|^sha256hash$/i

/** A query as sent, so the agent sees it exists and how it pages; secret-like values are masked. */
export function supplierObservationQuery(search: string): string {
  const shown = [...new URLSearchParams(search)].slice(0, 20).map(([key, value]) => {
    const name = key.replace(/[^\w.[\]-]/g, '').slice(0, 80)
    if (!value) {
      return name
    }
    const open = pagingKey.test(key.replace(/[^a-z0-9]/gi, ''))
    const masked =
      !open && (privateKey.test(key) || secretQueryKey.test(key) || value.length >= 40)
        ? '[masqué]'
        : supplierObservationText(value, 200).replace(/[\s&?#]/g, '+')
    return `${name}=${masked}`
  })
  return shown.length ? `?${shown.join('&')}` : '?'
}

export function supplierObservationAddress(url: URL) {
  return {
    url: url.origin + supplierObservationText(url.pathname, 1800),
    queryKeys: [...new Set(url.searchParams.keys())]
      .filter(
        (key) =>
          !privateKey.test(key) &&
          !/^(?:code|state)$/i.test(key) &&
          supplierObservationText(key, 81) === key
      )
      .slice(0, 20)
  }
}

export function supplierObservationText(value: string, maximum = 240, queries = false): string {
  return redactSecretLike(value)
    .replace(/https?:\/\/[^\s"'<>]+/gi, (address) => {
      const url = URL.parse(address)
      return url ? `${url.origin}${url.pathname}${queries ? url.search : ''}` : '[redacted-url]'
    })
    .replace(/\?[^\s"'<>]*/g, (query) =>
      queries ? supplierObservationQuery(query) : '?[redacted-query]'
    )
    .replace(/#(?:[^\s"'<>]*(?:token|code|state)=)[^\s"'<>]*/gi, '#[redacted-query]')
    .replace(
      /\b(?:otp|verification code|code de vérification)\s*[:=]?\s*[a-z0-9-]{4,16}/gi,
      '[redacted-code]'
    )
    .replace(/\b[\w.%+-]+@[\w.-]+\.[a-z]{2,}\b/gi, '[redacted-email]')
    .replace(/\b[\w-]{12,}\.[\w-]{12,}\.[\w-]{8,}\b/g, '[redacted-secret]')
    .replace(/\b[A-Za-z0-9_~-]{40,}\b/g, '[redacted-secret]')
    .replace(/\s+/g, ' ')
    .slice(0, maximum)
}

/** Source text as written: only token-shaped runs are masked, so code and data stay readable. */
export function supplierScriptText(value: string): string {
  return value
    .replace(/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, '[redacted-secret]')
    .replace(/[A-Za-z0-9_-]{64,}={0,2}/g, '[redacted-secret]')
    .replace(
      /("[^"\n]{0,60}(?:password|passwd|secret|token|cookie|authorization|csrf|apikey|accesskey)[^"\n]{0,20}"\s*:\s*)"[^"\n]*"/gi,
      '$1"[redacted-secret]"'
    )
}

export function supplierObservationJson(
  input: unknown,
  options?: { productKeys?: boolean }
): SupplierPortalObservedValue {
  const dropped = options?.productKeys
    ? /^(?:auth|pwd|headers)$/i
    : /^(?:auth|pwd|key|code|state|headers|config|request)$/i
  let remaining = 1000
  function visit(value: unknown, depth: number): SupplierPortalObservedValue {
    if (--remaining < 0 || depth > 7) {
      return '[truncated]'
    }
    if (value === null || typeof value === 'boolean') {
      return value
    }
    if (typeof value === 'number') {
      return Number.isFinite(value) ? value : null
    }
    if (typeof value === 'string') {
      return options?.productKeys
        ? supplierObservationText(value, 2000, true)
        : supplierObservationText(value, 500)
    }
    if (Array.isArray(value)) {
      return value.slice(0, 40).map((entry) => visit(entry, depth + 1))
    }
    if (typeof value !== 'object') {
      return null
    }
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, 60)
        .flatMap(([key, entry]) => {
          const folded = key.replace(/[^a-z0-9]/gi, '')
          if (dropped.test(folded)) {
            return []
          }
          const name = supplierObservationText(key, 80)
          if (
            pagingKey.test(folded) &&
            (typeof entry === 'number' || (typeof entry === 'string' && entry.length <= 500))
          ) {
            // An opaque cursor is shown whole; an address still goes through the query masking.
            const opaque = typeof entry === 'number' || !/[?/]/.test(entry)
            return [[name, opaque ? entry : visit(entry, depth + 1)]]
          }
          // A private key keeps its name, so the agent knows the field exists.
          return [[name, privateKey.test(folded) ? '[masqué]' : visit(entry, depth + 1)]]
        })
    )
  }
  return visit(input, 0)
}

export function supplierObservationHtml(html: string) {
  const document = parseHtml(html)
  const remove = new Set(
    elements(
      document,
      (node) =>
        /^(script|style|input|textarea|select|template|noscript|iframe|object|embed)$/.test(
          node.tagName
        ) ||
        node.properties.hidden === true ||
        attribute(node, 'aria-hidden') === 'true'
    )
  )
  const pending: (ReturnType<typeof parseHtml> | ReturnType<typeof elements>[number])[] = [document]
  while (pending.length) {
    const node = pending.pop()!
    node.children = node.children.filter((child) => child.type !== 'element' || !remove.has(child))
    for (const child of node.children) {
      if (child.type === 'element') {
        pending.push(child)
      }
    }
  }
  const nodes = elements(document, () => true).slice(0, 500)
  return {
    text: supplierObservationText(textContent(document), 6000),
    structure: [
      ...new Set(nodes.map(describeConnectorPortalStructure).filter((value) => value !== null))
    ].slice(0, 80)
  }
}
