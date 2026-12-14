import type { Element } from 'hast'
import { parseConnectorHtml, requireSupplierResponse } from './declarative-supplier-response'
import { easyCmdLoginPath } from './easycmd-catalogue-reader'
import {
  easyCmdTableRows,
  observedEasyCmdOrderDetail,
  readEasyCmdOrderLines
} from './easycmd-order-detail'
import {
  easyCmdOrderPaths,
  hasOtherOrderListPage,
  orderListPages,
  type EasyCmdOrderList
} from './easycmd-order-list-pages'
import { SupplierLoginRequired, type SupplierOrder } from './supplier-adapter'
import { SupplierPaginationError, SupplierPortalContractError } from './supplier-failure-log'
import { attribute, elements, hasClass, textContent } from './supplier-html'
import { isSupplierPortalPushback } from './supplier-portal-pass'

// Safety bounds against looping portals; a healthy history ends long before.
const maxOrderPages = 1_000
const maxDetailsPerRun = 10_000

type OrderSummary = { order: SupplierOrder; detail?: URL }

function cells(row: Element, tagName: 'th' | 'td'): Element[] {
  return row.children.filter(
    (node): node is Element => node.type === 'element' && node.tagName === tagName
  )
}

function orderedDate(value: string): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})(?: \d{2}:\d{2}:\d{2})?$/.exec(value)
  if (!match) {
    return null
  }
  const [, day, month, year] = match
  const isoDate = `${year}-${month}-${day}`
  const date = new Date(`${isoDate}T00:00:00Z`)
  return Number.isFinite(date.valueOf()) && date.toISOString().startsWith(isoDate) ? isoDate : null
}

function isEmptyPendingOrderList(
  document: ReturnType<typeof parseConnectorHtml>,
  page: URL
): boolean {
  if (
    page.search ||
    elements(
      document,
      (node) => node.tagName === 'input' && attribute(node, 'type')?.toLowerCase() === 'password'
    ).length > 0
  ) {
    return false
  }
  const [title, ...otherTitles] = elements(document, (node) => node.tagName === 'title')
  const [content, ...otherContents] = elements(
    document,
    (node) =>
      node.tagName === 'div' && hasClass(node, 'container') && hasClass(node, 'body-content')
  )
  if (
    !title ||
    otherTitles.length ||
    !/^Commandes en attente(?: - .+)?$/u.test(textContent(title)) ||
    !content ||
    otherContents.length
  ) {
    return false
  }
  const [heading, message, ...otherHeadings] = content.children.filter(
    (node): node is Element =>
      node.type === 'element' && (node.tagName === 'h2' || node.tagName === 'h4')
  )
  return (
    otherHeadings.length === 0 &&
    heading?.tagName === 'h2' &&
    textContent(heading) === 'Commandes en attente' &&
    message?.tagName === 'h4' &&
    textContent(message) === 'Aucune commandes en attentes' &&
    !hasOtherOrderListPage(orderListPages(document, page, 'pending'), 1)
  )
}

function readOrderTable(
  document: ReturnType<typeof parseConnectorHtml>,
  page: URL,
  kind: EasyCmdOrderList
): OrderSummary[] {
  const dateHeader = kind === 'pending' ? 'Date' : 'Date de validation'
  const tables = elements(document, (node) => node.tagName === 'table')
  if (kind === 'pending' && tables.length === 0 && isEmptyPendingOrderList(document, page)) {
    return []
  }
  const matches = tables
    .filter((table) => hasClass(table, 'table-striped'))
    .flatMap((table) => {
      const [header, ...rows] = easyCmdTableRows(table)
      const headers = header ? cells(header, 'th').map(textContent) : []
      const dateColumn = headers.indexOf(dateHeader)
      const referenceColumn = headers.indexOf('Commande')
      return dateColumn === -1 || referenceColumn === -1
        ? []
        : [{ rows, dateColumn, referenceColumn }]
    })
  const [table] = matches
  if (!table || matches.length !== 1) {
    throw new SupplierPortalContractError('La liste des commandes Easy CMD n’a pas été reconnue.')
  }
  const { rows, dateColumn, referenceColumn } = table
  const orders = new Map<string, OrderSummary>()
  for (const row of rows) {
    const values = cells(row, 'td').map(textContent)
    if (!values.length) {
      continue
    }
    const reference = values[referenceColumn]
    const orderedOn = orderedDate(values[dateColumn] ?? '')
    if (
      !reference ||
      !/^CM(?!0+$)\d{1,16}$/.test(reference) ||
      !orderedOn ||
      orders.has(reference)
    ) {
      throw new SupplierPortalContractError('Une commande Easy CMD n’a pas été reconnue.')
    }
    orders.set(reference, {
      detail: observedEasyCmdOrderDetail(row, page),
      order: {
        id: reference,
        reference,
        orderedOn,
        status: kind === 'pending' ? 'En attente' : 'Validée',
        totalCents: null,
        currency: 'EUR',
        detailsStatus: 'unavailable',
        lines: [],
        source: 'portal',
        sourceUrl: page.href
      }
    })
  }
  return [...orders.values()]
}

async function readPage(origin: string, path: string, read: (path: string) => Promise<Response>) {
  const url = new URL(path, origin)
  const response = await read(path)
  requireSupplierResponse(response, new URL(easyCmdLoginPath, origin))
  if (
    response.url !== url.href ||
    !/^text\/html\b/i.test(response.headers.get('content-type') ?? '')
  ) {
    throw new SupplierPortalContractError('Le portail Easy CMD a renvoyé une page inattendue.')
  }
  return { url, document: parseConnectorHtml(await response.text()) }
}

function isPartialHistoryStop(error: unknown) {
  return error instanceof SupplierPaginationError || isSupplierPortalPushback(error)
}

async function readOrderList(
  origin: string,
  read: (path: string) => Promise<Response>,
  kind: EasyCmdOrderList,
  { firstPageOnly = false } = {}
) {
  const orders = new Map<string, OrderSummary>()
  let paginated = false
  let truncated = false
  let pages = 0
  let path: string | undefined = easyCmdOrderPaths[kind]
  while (path) {
    try {
      if (pages >= maxOrderPages) {
        throw new SupplierPaginationError(
          'La limite de lecture des commandes Easy CMD a été atteinte.'
        )
      }
      const { url, document } = await readPage(origin, path, read)
      const summaries = readOrderTable(document, url, kind)
      if (summaries.some(({ order }) => orders.has(order.id))) {
        throw new SupplierPaginationError('Une commande Easy CMD apparaît sur plusieurs pages.')
      }
      pages += 1
      for (const summary of summaries) {
        orders.set(summary.order.id, summary)
      }
      const links = orderListPages(document, url, kind)
      paginated ||= hasOtherOrderListPage(links, pages)
      path = firstPageOnly ? undefined : links.get(pages + 1)
      truncated = Boolean(path) || (firstPageOnly && paginated)
      if (!path && [...links.keys()].some((number) => number > pages)) {
        throw new SupplierPaginationError('La pagination des commandes Easy CMD est incomplète.')
      }
    } catch (error) {
      // Older validated pages are optional: keep the recent history instead of failing the import.
      if (kind !== 'validated' || pages === 0 || !isPartialHistoryStop(error)) {
        throw error
      }
      truncated = true
      path = undefined
    }
  }
  return { orders, pages, paginated, truncated }
}

export async function readEasyCmdOrders(
  origin: string,
  read: (path: string) => Promise<Response>,
  {
    knownOrderDetails = new Set<string>(),
    detailLimit = maxDetailsPerRun,
    readDetails = true,
    revision = 1,
    reportReadFailure,
    validatedPages = 'all'
  }: {
    knownOrderDetails?: ReadonlySet<string>
    /** Bounded live proofs read only a few details. */
    detailLimit?: number
    readDetails?: boolean
    /** Cart checks only need the latest validated orders. */
    validatedPages?: 'all' | 'first'
    revision?: number
    reportReadFailure?: (error: unknown) => void
  } = {}
) {
  const pending = await readOrderList(origin, read, 'pending')
  const validated = await readOrderList(origin, read, 'validated', {
    firstPageOnly: validatedPages === 'first'
  })
  const complete = validated.paginated && !validated.truncated
  const scope: false | 'portal-latest' =
    validatedPages === 'all' && !validated.paginated && !validated.truncated && 'portal-latest'
  const orders = pending.orders
  for (const summary of validated.orders.values()) {
    const previous = orders.get(summary.order.id)
    orders.set(summary.order.id, { ...summary, detail: summary.detail ?? previous?.detail })
  }
  const summaries = [...orders.values()]
  const unread = summaries.filter(({ order }) => !knownOrderDetails.has(order.id))
  const drafts = summaries.filter(
    ({ order }) => order.status === 'En attente' && knownOrderDetails.has(order.id)
  )
  const pendingDetails = unread.filter(({ detail }) => detail)
  const limit = Math.min(maxDetailsPerRun, detailLimit)
  const offset =
    pendingDetails.length > limit
      ? ((Math.max(1, revision) - 1) * limit) % pendingDetails.length
      : 0
  const batch = readDetails
    ? [
        ...pendingDetails.slice(offset),
        ...pendingDetails.slice(0, offset),
        ...drafts.filter(({ detail }) => detail)
      ].slice(0, limit)
    : []
  let reported = false
  for (const summary of batch) {
    const target = summary.detail!
    try {
      const { document } = await readPage(origin, target.pathname + target.search, read)
      const lines = readEasyCmdOrderLines(document)
      if (!lines) {
        throw new SupplierPortalContractError('Les lignes de la commande n’ont pas été reconnues.')
      }
      summary.order = { ...summary.order, detailsStatus: 'available', lines }
    } catch (error) {
      if (error instanceof SupplierLoginRequired) {
        throw error
      }
      if (!reported) {
        reported = true
        reportReadFailure?.(error)
      }
      if (isSupplierPortalPushback(error)) {
        break
      }
    }
  }
  const incomplete = summaries.some(
    ({ order }) => order.detailsStatus === 'unavailable' && !knownOrderDetails.has(order.id)
  )
  const notice = [
    !complete &&
      !scope &&
      (validated.paginated
        ? 'Toutes les pages de commandes validées n’ont pas pu être lues : les commandes plus anciennes ne sont peut-être pas importées.'
        : 'Le portail n’a présenté qu’une page de commandes validées : les commandes plus anciennes ne sont peut-être pas importées.'),
    incomplete && 'Les détails de certaines commandes restent indisponibles.'
  ].filter(Boolean)
  return {
    orders: summaries.map(({ order }) => order),
    orderCoverage: { pages: pending.pages + validated.pages, complete, ...(scope && { scope }) },
    ...(notice.length && { notice: notice.join(' ') })
  }
}
