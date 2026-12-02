import type { Root } from 'hast'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import { declarativeAccount, declarativeSupplierFingerprint } from './declarative-supplier-payloads'
import { projectConnectorResponse } from './declarative-supplier-projection'
import { parseConnectorHtml, readConnectorJsonScript } from './declarative-supplier-response'
import { SupplierLoginRequired } from './supplier-adapter'
import type { SupplierPortalCatalogue } from './supplier-catalogue-preview'
import { elements, textContent } from './supplier-html'

type HtmlPreview = Extract<
  NonNullable<PegolottiDeclarativeSupplierManifest['portalPreview']>,
  { kind: 'html' }
>

const assetExtensions: Readonly<Record<string, RegExp>> = {
  stylesheet: /\.css$/i,
  image: /\.(?:avif|gif|ico|jpe?g|png|svg|webp)$/i,
  font: /\.(?:otf|ttf|woff2?)$/i
}

export function allowDeclarativeCatalogueResource(url: URL, type: string): boolean {
  return Object.hasOwn(assetExtensions, type) && assetExtensions[type]!.test(url.pathname)
}

function accountId(document: Root, evidence: HtmlPreview['account']): string | null {
  try {
    const value =
      evidence.kind === 'get'
        ? projectConnectorResponse(readConnectorJsonScript(document, evidence.scriptId), {
            kind: 'get',
            path: evidence.path,
            convert: 'string'
          })
        : projectConnectorResponse(document, evidence)
    const account = declarativeAccount.safeParse({ id: value })
    return account.success ? account.data.id : null
  } catch {
    return null
  }
}

export function readDeclarativeSupplierCataloguePreview(
  html: string,
  manifest: PegolottiDeclarativeSupplierManifest,
  expectedAccountKey: string
): SupplierPortalCatalogue {
  const preview = manifest.portalPreview
  if (preview?.kind !== 'html') {
    throw new Error(`L’aperçu du portail ${manifest.name} est indisponible.`)
  }
  const document = parseConnectorHtml(html)
  const id = accountId(document, preview.account)
  if (id === null || declarativeSupplierFingerprint(manifest.origin, id) !== expectedAccountKey) {
    throw new SupplierLoginRequired(`La session ${manifest.name} a expiré ou le compte a changé.`)
  }

  const names = projectConnectorResponse(document, {
    kind: 'list',
    selector: preview.products,
    item: { kind: 'element', take: 'text' }
  })
  if (!Array.isArray(names)) {
    throw new Error(`Le catalogue ${manifest.name} est indisponible.`)
  }
  const products = names
    .filter((value): value is string => typeof value === 'string' && Boolean(value.trim()))
    .slice(0, 8)
    .map((name) => name.trim().slice(0, 240))
  const [title] = elements(document, (node) => node.tagName === 'title')
  return {
    title: (title && textContent(title).trim().slice(0, 160)) || `Catalogue ${manifest.name}`,
    products,
    url: new URL(preview.path, manifest.origin).href
  }
}
