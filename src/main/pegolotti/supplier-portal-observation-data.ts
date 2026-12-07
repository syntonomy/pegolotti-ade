import type { SupplierPortalObservedValue } from '../../shared/supplier-portal-rendered-observation'
import { redactSecretLike } from '../../shared/crash-reporting/crash-report-redaction'
import { isConnectorReadPath } from './connector-portal-route-policy'
import { attribute, elements, parseHtml, textContent } from './supplier-html'
import { describeConnectorPortalStructure } from './connector-portal-structure'

const privateKey =
  /password|passwd|secret|token|cookie|authorization|authentication|credential|csrf|nonce|session|otp|verificationcode|authcode|clientkey|apikey|accesskey|privatekey|signingkey/i
export function supplierObservationResourceUrl(
  value: string,
  observedReadPath?: (url: URL) => boolean
): URL | null {
  const url = URL.parse(value)
  if (
    url?.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    url.href.length > 8192 ||
    (!isConnectorReadPath(url.pathname) && !observedReadPath?.(url)) ||
    /(?:^|\/)(?:oauth2?|auth|token|userinfo|session)(?:\/|$)/i.test(url.pathname) ||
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

export function supplierObservationReadUrl(
  readUrl: (value: string) => URL | null,
  observedReadPath?: (url: URL) => boolean
) {
  return (value: string) =>
    supplierObservationResourceUrl(
      value,
      (url) => observedReadPath?.(url) === true && readUrl(url.href) !== null
    )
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

export function supplierObservationText(value: string, maximum = 240): string {
  return redactSecretLike(value)
    .replace(/https?:\/\/[^\s"'<>]+/gi, (address) => {
      const url = URL.parse(address)
      return url ? `${url.origin}${url.pathname}` : '[redacted-url]'
    })
    .replace(/\?[^\s"'<>]*/g, '?[redacted-query]')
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

export function supplierObservationJson(input: unknown): SupplierPortalObservedValue {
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
      return supplierObservationText(value, 500)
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
          return privateKey.test(folded) ||
            /^(?:auth|pwd|key|code|state|headers|config|request)$/i.test(folded)
            ? []
            : [[supplierObservationText(key, 80), visit(entry, depth + 1)]]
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
