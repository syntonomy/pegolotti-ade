import type { PegolottiLiveSupplierId, PegolottiOrder } from '../../shared/pegolotti'
import { pegolottiInvoiceRecordFilter } from '../../shared/pegolotti-invoice-record-filters'
import { countOrderLinesToReview } from '../../shared/pegolotti-order-chat'
import {
  pegolottiRecordSearch,
  pegolottiRecordWithinDates
} from '../../shared/pegolotti-price-record-filters'
import { pdfTextViaWorker } from '../google/google-pdf-text-client'
import type { PegolottiService } from '../pegolotti'

const maxInvoiceText = 24_000

export async function listSupplierInvoices(
  service: Pick<PegolottiService, 'snapshot'>,
  supplier: PegolottiLiveSupplierId,
  {
    numero,
    depuis,
    jusqua,
    limite
  }: {
    numero?: string
    depuis?: string
    jusqua?: string
    limite?: number
  }
) {
  if (depuis && jusqua && depuis > jusqua) {
    return { erreur: 'La date de début doit précéder ou égaler la date de fin.' }
  }
  const snapshot = await service.snapshot()
  const source = snapshot.suppliers.find(({ id }) => id === supplier)
  const invoiceMatches = pegolottiInvoiceRecordFilter({ from: depuis, to: jusqua, query: numero })
  const matches = snapshot.invoices.filter(
    (invoice) => invoice.supplierId === supplier && invoiceMatches(invoice, source?.name)
  )
  return {
    total: matches.length,
    factures: matches
      .slice(0, limite ?? 10)
      .map(({ supplierId: _supplierId, ...invoice }) => invoice),
    invoiceImport: source?.invoiceImport,
    note:
      source?.invoiceImport === 'manual'
        ? 'Le portail ne fournit pas les factures. Les PDF enregistrés dans le dossier « Factures reçues » (Accueil), à la main ou par une règle de messagerie, sont importés automatiquement.'
        : (source?.error ?? null)
  }
}

export async function readSupplierPdfText(pdf: Uint8Array) {
  const { text, pages } = await pdfTextViaWorker(new Uint8Array(pdf)).catch(() => ({
    text: '',
    pages: null
  }))
  const hasText = text.replace(/^--- page \d+ ---$/gm, '').trim().length > 0
  return {
    pages,
    etat: !hasText ? 'texte_non_disponible' : text.length > maxInvoiceText ? 'partiel' : 'lu',
    texte: hasText ? text.slice(0, maxInvoiceText) : null
  }
}

export async function readSupplierInvoiceText(
  service: Pick<PegolottiService, 'supplierInvoiceDocument' | 'supplierInvoiceAnalysis'>,
  supplier: PegolottiLiveSupplierId,
  id: string
) {
  const pdf = await service.supplierInvoiceDocument(supplier, id)
  const analyse = await service.supplierInvoiceAnalysis(supplier, id)
  return { id, analyse, ...(await readSupplierPdfText(pdf)) }
}

export async function readSupplierInvoiceByNumber(
  service: Pick<
    PegolottiService,
    'snapshot' | 'supplierInvoiceDocument' | 'supplierInvoiceAnalysis'
  >,
  supplier: PegolottiLiveSupplierId,
  number: string,
  isCurrent: () => boolean
) {
  const query = number.toLocaleLowerCase('fr')
  const { invoices } = await service.snapshot()
  const matches = invoices.filter(
    (invoice) =>
      invoice.supplierId === supplier && invoice.number?.trim().toLocaleLowerCase('fr') === query
  )
  const [entry] = matches
  if (matches.length !== 1 || !entry) {
    return {
      etat: matches.length > 1 ? 'numero_ambigu' : 'facture_introuvable',
      factures: matches.slice(0, 10).map(({ id, number, issuedOn }) => ({ id, number, issuedOn }))
    }
  }
  if (!isCurrent()) {
    throw new Error('La facture ne fait plus partie du compte autorisé.')
  }
  return { original: entry, ...(await readSupplierInvoiceText(service, supplier, entry.id)) }
}

export async function readSupplierStatus(
  service: Pick<PegolottiService, 'snapshot' | 'readSupplierRunHistory'>,
  supplier: PegolottiLiveSupplierId
) {
  const snapshot = await service.snapshot()
  const source = snapshot.suppliers.find((entry) => entry.id === supplier)
  if (!source) {
    throw new Error('Fournisseur introuvable.')
  }
  const {
    name,
    status,
    connectionStatus,
    lastSyncedAt,
    monitoring,
    error,
    invoiceImport,
    orderHistory,
    orderSource
  } = source
  const runs = await service.readSupplierRunHistory(supplier, 3)
  return {
    name,
    status,
    connectionStatus,
    lastSyncedAt,
    monitoring,
    invoiceImport,
    orderHistory,
    orderSource,
    note: error,
    runs: runs.map(
      ({
        trigger,
        startup,
        status,
        startedAt,
        finishedAt,
        priceCount,
        priceChanges,
        invoiceCount,
        message
      }) => ({
        trigger: startup ? ('startup' as const) : trigger,
        status,
        startedAt,
        finishedAt,
        priceCount,
        priceChanges,
        invoiceCount,
        message
      })
    )
  }
}

export async function consultSupplierOrders(
  service: Pick<PegolottiService, 'snapshot'>,
  supplier: PegolottiLiveSupplierId,
  orderId?: string,
  {
    numero,
    recherche,
    depuis,
    jusqua,
    source: orderSource,
    a_rapprocher,
    limite = 20,
    decalage = 0
  }: {
    numero?: string
    recherche?: string
    depuis?: string
    jusqua?: string
    source?: PegolottiOrder['source']
    a_rapprocher?: boolean
    limite?: number
    decalage?: number
  } = {}
) {
  if (depuis && jusqua && depuis > jusqua) {
    return { erreur: 'La date de début doit précéder ou égaler la date de fin.' }
  }
  const snapshot = await service.snapshot()
  const source = snapshot.suppliers.find(({ id }) => id === supplier)
  if (!source || (!source.orderHistory && source.orderSource !== 'invoice')) {
    return { etat: 'historique_indisponible' }
  }
  const filters = {
    ...(numero && { number: numero }),
    ...(recherche && { query: recherche }),
    ...(depuis && { from: depuis }),
    ...(jusqua && { to: jusqua }),
    ...(orderSource && { source: orderSource }),
    ...(a_rapprocher && { toReview: true })
  }
  const scope = { fournisseur: source.name, ...(Object.keys(filters).length > 0 && { filters }) }
  const matches = pegolottiRecordSearch(recherche ?? '')
  const orders = (snapshot.orders ?? []).filter(
    (order) =>
      order.supplierId === supplier &&
      (!numero || order.reference.toLocaleLowerCase('fr') === numero.toLocaleLowerCase('fr')) &&
      (!orderSource || (order.source ?? 'portal') === orderSource) &&
      (!a_rapprocher || countOrderLinesToReview(order) > 0) &&
      pegolottiRecordWithinDates(order.orderedOn ?? order.sourceInvoiceIssuedOn, depuis, jusqua) &&
      matches(
        order.reference,
        source.name,
        ...order.lines.flatMap((line) => [line.name, line.reference])
      )
  )
  if (orderId || (numero && orders.length === 1)) {
    const order = orderId ? orders.find(({ id }) => id === orderId) : orders[0]
    return { ...scope, commande: order ?? null }
  }
  return {
    ...scope,
    total: orders.length,
    prochainDecalage: orders.length > decalage + limite ? decalage + limite : null,
    commandes: orders.slice(decalage, decalage + limite).map(({ lines, ...order }) => ({
      ...order,
      lignesDisponibles: lines.length
    }))
  }
}
