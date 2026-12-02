import type { Root } from 'hast'
import type { PegolottiOdooSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import { elements, rawText } from './supplier-html'

export {
  attribute,
  elements,
  hasClass,
  parseEuroCents,
  parseHtml,
  textContent
} from './supplier-html'

export type OdooWebsitePortal = Pick<PegolottiOdooSupplierManifest, 'origin' | 'name' | 'routes'>

export function odooUrl(href: string, origin: string): URL | null {
  try {
    const url = new URL(href, origin)
    return url.origin === origin && !url.username && !url.password ? url : null
  } catch {
    return null
  }
}

export function frontendAccount(root: Root): number | null {
  for (const script of elements(root, (node) => node.tagName === 'script')) {
    const matched = /(?:^|\n)\s*odoo\.__session_info__\s*=\s*(\{[^\r\n]*\})\s*;/.exec(
      rawText(script)
    )
    if (!matched) {
      continue
    }
    try {
      const session: unknown = JSON.parse(matched[1]!)
      if (session && typeof session === 'object' && 'uid' in session && 'is_public' in session) {
        if (
          session.is_public === false &&
          typeof session.uid === 'number' &&
          Number.isSafeInteger(session.uid) &&
          session.uid > 0
        ) {
          return session.uid
        }
      }
    } catch {
      return null
    }
  }
  return null
}
