import type { Root } from 'hast'
import { declarativeSupplierFingerprint } from './declarative-supplier-payloads'
import { parseConnectorHtml, requireSupplierResponse } from './declarative-supplier-response'
import { SupplierLoginRequired } from './supplier-adapter'
import { SupplierPortalContextError, SupplierPortalContractError } from './supplier-failure-log'
import { attribute, elements, hasClass, textContent } from './supplier-html'

export const easyCmdLoginPath = '/Account/Login'

export const easyCmdCataloguePaths = {
  entry: '/Home/SelectClient',
  preparation: '/Home/PasserCommande',
  script: '/Scripts/passerCommande_articles_1.js',
  families: '/Home/getListeFamilles',
  subfamilies: '/Home/getListeSousFamilles',
  articles: '/Home/getListeArticles'
} as const

type EasyCmdTransport = {
  readHtml(path: string): Promise<Response>
  postReadForm(path: string, body: URLSearchParams): Promise<Response>
}

type CatalogueFamily = { id: string; label: string }
export type EasyCmdArticle = {
  id: string
  label: string
  reference: string | null
  barcode: string | null
  imageName: string | null
  description: string | null
  packaging: string | null
  lot: number | null
  unit: string | null
  inStock: boolean | null
  promotion: boolean | null
  priceHt: number | null
  priceTtc: number | null
  vat: number | null
  familyId: string | null
  familyLabel: string | null
  parentFamilyId: string | null
  parentFamilyLabel: string | null
}

type ReadForm = 'families' | 'subfamilies' | 'articles'
type CatalogueSelection = {
  accountKey: string
  families: Set<string>
  subfamilies: Map<string, Set<string>>
}

const maxJsonBytes = 8 * 1024 * 1024
const maxRows = 10_000
const catalogueId = /^[A-Za-z0-9_-]{1,64}$/

function invalidReply(): never {
  throw new SupplierPortalContractError('Le catalogue Easy CMD a renvoyé un format inattendu.')
}

function exactPath(value: string, origin: string, path: string): boolean {
  const url = URL.parse(value, origin)
  return url?.href === new URL(path, origin).href
}

export function isEasyCmdCatalogueHome(document: Root, pageUrl: URL): boolean {
  const links = elements(document, (node) => node.tagName === 'a')
  const brand = links.some(
    (node) =>
      hasClass(node, 'navbar-brand') &&
      attribute(node, 'href') === '/' &&
      /^easy\s+cmd\b/i.test(textContent(node))
  )
  return (
    brand &&
    links.some((node) => {
      const href = attribute(node, 'href')
      return href !== null && exactPath(href, pageUrl.origin, easyCmdCataloguePaths.entry)
    })
  )
}

export function readEasyCmdAccount(document: Root, origin: string) {
  const [client, ...otherClients] = elements(
    document,
    (node) => attribute(node, 'id') === 'clientID'
  )
  const clientId = client && attribute(client, 'value')
  if (!client || otherClients.length || !clientId || !catalogueId.test(clientId)) {
    throw new SupplierLoginRequired('Le compte Easy CMD doit être vérifié à nouveau.')
  }
  return { clientId, accountKey: declarativeSupplierFingerprint(origin, clientId) }
}

function readPreparation(html: string, origin: string): { clientId: string; accountKey: string } {
  const document = parseConnectorHtml(html)
  const account = readEasyCmdAccount(document, origin)
  const byId = (id: string) => elements(document, (node) => attribute(node, 'id') === id)
  const script = elements(document, (node) => {
    const src = node.tagName === 'script' ? attribute(node, 'src') : null
    const url = src && URL.parse(src, origin)
    return Boolean(
      url &&
      url.origin === origin &&
      url.pathname === easyCmdCataloguePaths.script &&
      !url.username &&
      !url.password &&
      !url.hash &&
      [...url.searchParams.keys()].every((key) => key === 'version')
    )
  })
  if (byId('modalDesFamilles').length !== 1 || script.length !== 1) {
    throw new SupplierPortalContextError('Le sélecteur de familles Easy CMD est indisponible.')
  }
  const [order, ...otherOrders] = byId('idCommande_text')
  if (
    !order ||
    otherOrders.length ||
    order.tagName !== 'input' ||
    attribute(order, 'type') !== 'text' ||
    attribute(order, 'value') !== 'CM000000'
  ) {
    throw new SupplierPortalContextError('Le portail Easy CMD ne présente pas une commande vierge.')
  }
  return account
}

async function readJsonReply(response: Response): Promise<unknown> {
  if (!/^application\/json\b/i.test(response.headers.get('content-type') ?? '')) {
    return invalidReply()
  }
  const bytes = await response.arrayBuffer()
  if (bytes.byteLength > maxJsonBytes) {
    return invalidReply()
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return invalidReply()
  }
}

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return invalidReply()
  }
  return value as Record<string, unknown>
}

function readId(value: unknown): string | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? String(value)
    : null
}

function readLabel(value: unknown, maxLength = 240): string | null {
  if (typeof value !== 'string' || value.length > maxLength) {
    return null
  }
  const label = value.replace(/\s+/g, ' ').trim()
  return label && !/[\p{Cc}\p{Cf}]/u.test(label) ? label : null
}

function readNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function readFlag(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}

function readImageName(value: unknown): string | null {
  return typeof value === 'string' &&
    value.length <= 240 &&
    /^[^/\\?#%\p{Cc}\p{Cf}\p{Cs}]+\.(?:jpe?g|png|webp)$/iu.test(value)
    ? value
    : null
}

function readFamily(row: Record<string, unknown>): CatalogueFamily {
  const id = readId(row.idFamille)
  const label = readLabel(row.libelle)
  if (id === null || label === null) {
    return invalidReply()
  }
  return { id, label }
}

function readArticle(row: Record<string, unknown>): EasyCmdArticle {
  const id = readId(row.idArticle)
  const label = readLabel(row.libelle)
  if (id === null || label === null) {
    return invalidReply()
  }
  return {
    id,
    label,
    reference: readLabel(row.code),
    barcode: readLabel(row.articleBarcode),
    imageName: readImageName(row.nomImage),
    description: readLabel(row.descriptionArticle, 5000),
    packaging: readLabel(row.conditionnement_info),
    lot: readNumber(row.conditionnementLotWeb),
    unit: readLabel(row.unite),
    inStock: readFlag(row.EnStock),
    promotion: readFlag(row.promotion),
    priceHt: readNumber(row.articlePrixVenteHT),
    priceTtc: readNumber(row.articlePrixVenteTTC),
    vat: readNumber(row.articlePrixVenteTVA),
    familyId: readId(row.idFamille),
    familyLabel: readLabel(row.libelleFamille),
    parentFamilyId: readId(row.idFamillePere),
    parentFamilyLabel: readLabel(row.libelleFamillePere)
  }
}

function readRows<Result extends { id: string }>(
  value: unknown,
  readRow: (row: Record<string, unknown>) => Result
): Result[] {
  if (!Array.isArray(value) || value.length > maxRows) {
    return invalidReply()
  }
  const rows = value.map((row: unknown) => readRow(record(row)))
  if (new Set(rows.map(({ id }) => id)).size !== rows.length) {
    return invalidReply()
  }
  return rows
}

export function createEasyCmdCatalogueReader(origin: string, transport: EasyCmdTransport) {
  let selection: CatalogueSelection | undefined

  async function preparation(expectedAccountKey?: string) {
    const response = await transport.readHtml(easyCmdCataloguePaths.entry)
    requireSupplierResponse(response)
    if (!response.url || !exactPath(response.url, origin, easyCmdCataloguePaths.preparation)) {
      throw new SupplierLoginRequired('Le compte Easy CMD doit être vérifié à nouveau.')
    }
    if (
      !/^(?:text\/html|application\/xhtml\+xml)\b/i.test(response.headers.get('content-type') ?? '')
    ) {
      return invalidReply()
    }
    const account = readPreparation(await response.text(), origin)
    if (selection?.accountKey !== account.accountKey) {
      selection = { accountKey: account.accountKey, families: new Set(), subfamilies: new Map() }
    }
    if (expectedAccountKey !== undefined && account.accountKey !== expectedAccountKey) {
      throw new SupplierLoginRequired('Le compte a changé sur le portail Easy CMD.')
    }
    return { ...account, selection }
  }

  async function request(role: ReadForm, expectedAccountKey?: string, familyId?: string) {
    const account = await preparation(expectedAccountKey)
    const body = new URLSearchParams({ clientId: account.clientId })
    if (familyId !== undefined) {
      const { families, subfamilies } = account.selection
      const knownSubfamily =
        role === 'articles' && [...subfamilies.values()].some((ids) => ids.has(familyId))
      if (!families.has(familyId) && !knownSubfamily) {
        throw new SupplierPortalContextError('Cette famille Easy CMD n’a pas encore été observée.')
      }
      body.set('idFamille', familyId)
    }
    const path = easyCmdCataloguePaths[role]
    const response = await transport.postReadForm(path, body)
    requireSupplierResponse(response)
    if (response.redirected || !response.url || !exactPath(response.url, origin, path)) {
      return invalidReply()
    }
    const reply = record(await readJsonReply(response))
    if (reply.success !== true) {
      return invalidReply()
    }
    const verified = await preparation(account.accountKey)
    return { reply, accountKey: verified.accountKey, selection: verified.selection }
  }

  return {
    async verifyAccount(): Promise<string> {
      return (await preparation()).accountKey
    },
    async readFamilies(expectedAccountKey?: string) {
      const { reply, accountKey, selection } = await request('families', expectedAccountKey)
      const rows = readRows(reply.familles, readFamily)
      selection.families = new Set(rows.map(({ id }) => id))
      for (const id of selection.subfamilies.keys()) {
        if (!selection.families.has(id)) {
          selection.subfamilies.delete(id)
        }
      }
      return { accountKey, count: rows.length, rows }
    },
    async readSubfamilies(familyId: string, expectedAccountKey?: string) {
      const { reply, accountKey, selection } = await request(
        'subfamilies',
        expectedAccountKey,
        familyId
      )
      const rows = readRows(reply.sousFamille, readFamily)
      if (selection.families.has(familyId)) {
        selection.subfamilies.set(familyId, new Set(rows.map(({ id }) => id)))
      }
      return { accountKey, count: rows.length, rows }
    },
    async readArticles(familyId: string, expectedAccountKey?: string) {
      const { reply, accountKey } = await request('articles', expectedAccountKey, familyId)
      const rows = readRows(reply.articles, readArticle)
      return {
        accountKey,
        count: rows.length,
        rows,
        family: readLabel(reply.libelleFamille),
        subfamily: readLabel(reply.libelleSousFamille)
      }
    }
  }
}
