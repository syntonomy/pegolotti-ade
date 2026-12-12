/** Supplier page captures go into the repository: only what the portal readers need survives. */

const REDACTED = 'masque'
const emailPattern = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g
const phonePattern = /(?<![\w.,])(?:\+33[\s.-]?|0)[1-9](?:[\s.-]?\d{2}){4}(?![\w,])/g
const ibanPattern = /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,7}(?:\s?[A-Z0-9]{1,3})?\b/g
const registrationPattern =
  /\b(SIRE[NT]|TVA(?:\s+intracommunautaire)?|N°\s*TVA|VAT|RCS|EORI)(\s*(?:n°|:)?\s*)(?:[A-Z]{2}\s?)?\d[\d ]{6,20}\d/gi
const secretParameterNames = /^(?:token|secure_key|key|hash|access_token|sid|session_id)$/i
const secretParameter =
  /([?&;](?:token|secure_key|key|hash|access_token|sid|session_id)=)[^&"'#\s<]+/gi
const secretInputName = /token|csrf|secret|key|nonce|session|passw|client|customer|user/i
const personalInputName =
  /mail|phone|tel|mobile|firstname|lastname|name|nom|prenom|address|adresse|city|ville|postcode|zip|siret|siren|vat|company|societe/i
const prestashopState =
  /((?:^|[;\r\n])\s*(?:var|let|const)\s+prestashop\s*=\s*)(\{[\s\S]*\})(\s*;?\s*)$/
const odooSession = /((?:^|\n)\s*odoo\.__session_info__\s*=\s*)(\{[^\r\n]*\})(\s*;)/

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : undefined
}

/** An absolute https link without its token, key or session parameters, or nothing. */
export function portalCaptureLink(value: string, literals: readonly string[] = []): string | null {
  const url = URL.parse(value)
  if (url?.protocol !== 'https:') {
    return null
  }
  const kept = Array.from(url.searchParams).filter(([name]) => !secretParameterNames.test(name))
  url.search = new URLSearchParams(kept).toString()
  return redactText(url.href, literals)
}

function prestashopPages(urls: unknown): Record<string, string> | undefined {
  const pages = record(record(urls)?.pages)
  if (!pages) {
    return undefined
  }
  return Object.fromEntries(
    Object.entries(pages).flatMap(([name, value]) => {
      const link = typeof value === 'string' && portalCaptureLink(value)
      return link ? [[name, link]] : []
    })
  )
}

/** Keeps the shop settings and page links the readers use; drops the customer, cart and tokens. */
function prestashopStateScript(script: string): string {
  const matched = prestashopState.exec(script)
  if (!matched) {
    return ''
  }
  try {
    const state = record(JSON.parse(matched[2]!))
    const customer = record(state?.customer)
    const pages = prestashopPages(state?.urls)
    const signedIn = customer?.is_logged === true
    const kept = {
      ...(state?.configuration !== undefined && { configuration: state.configuration }),
      ...(state?.currency !== undefined && { currency: state.currency }),
      ...(pages && { urls: { pages } }),
      ...(customer && {
        customer: {
          is_logged: signedIn,
          ...(signedIn &&
            typeof customer.email === 'string' &&
            customer.email.includes('@') && { email: 'client@example.invalid' })
        }
      })
    }
    return `var prestashop = ${JSON.stringify(kept)};`
  } catch {
    return ''
  }
}

function odooSessionScript(script: string): string {
  const matched = odooSession.exec(script)
  if (!matched) {
    return ''
  }
  try {
    const session = record(JSON.parse(matched[2]!))
    const signedIn = session?.is_public === false && typeof session.uid === 'number'
    return `odoo.__session_info__ = ${JSON.stringify({ uid: signedIn ? 2 : null, is_public: !signedIn })};`
  } catch {
    return ''
  }
}

function scriptBody(attributes: string, body: string): string {
  if (/type\s*=\s*["']?application\/ld\+json/i.test(attributes)) {
    return redactText(body, [])
  }
  return prestashopStateScript(body) || odooSessionScript(body)
}

function inputTag(tag: string): string {
  const name = [...tag.matchAll(/\b(?:name|id)\s*=\s*["']([^"']*)["']/gi)]
    .map((match) => match[1])
    .join(' ')
  const type = /\btype\s*=\s*["']?([a-z]+)/i.exec(tag)?.[1]?.toLowerCase() ?? 'text'
  const hidesSecret = secretInputName.test(name) || type === 'password'
  const holdsPersonal =
    personalInputName.test(name) && !['hidden', 'submit', 'button', 'number'].includes(type)
  if (!hidesSecret && !holdsPersonal && !['email', 'tel'].includes(type)) {
    return tag
  }
  return tag.replace(/\bvalue\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i, `value="${REDACTED}"`)
}

function redactText(html: string, literals: readonly string[]): string {
  let result = html
  for (const literal of literals) {
    const trimmed = literal.trim()
    if (trimmed.length >= 3) {
      result = result.split(trimmed).join(REDACTED)
    }
  }
  return result
    .replace(emailPattern, 'client@example.invalid')
    .replace(secretParameter, `$1${REDACTED}`)
    .replace(ibanPattern, 'FR00 MASQUE')
    .replace(registrationPattern, `$1$2${REDACTED}`)
    .replace(phonePattern, '00 00 00 00 00')
}

/**
 * Removes comments, unread scripts, form secrets and personal values from a saved supplier page.
 * `literals` are the owner's own words to mask (names, restaurant, address, customer number).
 */
export function anonymizePortalCapture(html: string, literals: readonly string[] = []): string {
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, '')
  const scripts = withoutComments.replace(
    /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi,
    (_tag, attributes: string, body: string) => {
      const kept = scriptBody(attributes, body)
      const source = /\bsrc\s*=/i.test(attributes) ? '' : kept
      return `<script${attributes.replace(/\s(?:nonce|integrity)\s*=\s*("[^"]*"|'[^']*')/gi, '')}>${source}</script>`
    }
  )
  const inputs = scripts.replace(/<input\b[^>]*>/gi, inputTag)
  const metas = inputs.replace(
    /<meta\b[^>]*name\s*=\s*["'](?:csrf[-_]?token|csrf-param)["'][^>]*>/gi,
    ''
  )
  return redactText(metas, literals)
}

function detectedLeaks(text: string, anonymized: string): string[] {
  const leaks: string[] = []
  const emails = (text.match(emailPattern) ?? []).filter(
    (email) => email !== 'client@example.invalid'
  )
  if (emails.length) {
    leaks.push('email')
  }
  if ((text.match(phonePattern) ?? []).some((phone) => phone !== '00 00 00 00 00')) {
    leaks.push('phone')
  }
  if ((text.match(secretParameter) ?? []).some((value) => !value.endsWith(`=${REDACTED}`))) {
    leaks.push('secret-parameter')
  }
  if (anonymized !== text) {
    leaks.push('not-anonymized')
  }
  return leaks
}

/** What a committed capture page still exposes; an anonymized page reports nothing. */
export function portalCaptureLeaks(html: string): string[] {
  return detectedLeaks(html, anonymizePortalCapture(html))
}

/** What a committed capture description (its url and recorded reading) still exposes. */
export function portalCaptureRecordLeaks(json: string): string[] {
  return detectedLeaks(json, redactText(json, []))
}
