import { createHash } from 'node:crypto'
import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCatalogueState } from '../../shared/pegolotti-catalogue'
import type { SupplierCatalogueProducts, SupplierCommerce } from './supplier-commerce'
import { SupplierLoginRequired, type SupplierAdapter } from './supplier-adapter'
import type { PegolottiLogReporter } from './pegolotti-logs'
import { SupplierPaginationError, supplierFailureLog } from './supplier-failure-log'
import { waitForSupplierCataloguePage } from './supplier-catalogue-cadence'
import {
  createSupplierPromotionCatalogue,
  restoreSupplierPromotionCatalogue
} from './supplier-promotion-catalogue'
import type { SupplierPromotions } from './supplier-promotions'
import { supplierDocumentRecoveryWait } from './supplier-document-retry'
import {
  createSupplierPortalPass,
  withStoredSupplierPortalWait,
  type SupplierPortalWaitStore
} from './supplier-portal-pass'

const maxCataloguePages = 20_000

type CatalogueScan = Parameters<typeof scanCatalogue>[0]

// Aborts a catalogue reading because the service stops, not because its owner or source changed.
export class SupplierCatalogueInterrupted extends Error {
  constructor() {
    super('Le relevé de catalogue reprendra au prochain démarrage.')
  }
}

// One catalogue pass: a portal pause ends it with a retry date that resumes the same cursor.
export function scanSupplierCatalogue(scan: CatalogueScan): Promise<void> {
  return withStoredSupplierPortalWait(scan.portalWaits, () =>
    createSupplierPortalPass(scan.signal).run(() => scanCatalogue(scan))
  )
}

async function scanCatalogue({
  supplierId,
  supplier,
  catalogue,
  checkpoint,
  signal,
  verifiedAccount,
  products,
  account,
  state,
  promotions,
  isCurrent,
  onChange,
  report
}: {
  supplierId: PegolottiLiveSupplierId
  supplier: SupplierAdapter
  catalogue: NonNullable<SupplierAdapter['catalogue']>
  checkpoint: { scanId: string; cursor: string | null }
  signal: AbortSignal
  verifiedAccount?: string
  products: SupplierCatalogueProducts
  account: (supplier: SupplierAdapter) => Promise<string>
  state: (supplierId: PegolottiLiveSupplierId) => Promise<PegolottiCatalogueState>
  promotions?: Pick<SupplierPromotions['observations'], 'record'>
  isCurrent?: () => boolean | Promise<boolean>
  onChange?: (supplierId: PegolottiLiveSupplierId) => void
  report?: PegolottiLogReporter
  portalWaits?: SupplierPortalWaitStore
}): Promise<void> {
  const { scanId } = checkpoint
  const startedAt = new Date().toISOString()
  const sourceVersion = supplier.catalogueSourceVersion
  const promotionObservations =
    promotions && supplier.cataloguePromotionCoverage
      ? createSupplierPromotionCatalogue(supplier.cataloguePromotionCoverage)
      : undefined
  let cursor = checkpoint.cursor
  const visited = new Set<string>()
  const cursorHash = (value: string) => createHash('sha256').update(value).digest('base64url')
  const current = async () =>
    !signal.aborted &&
    supplier.catalogueSourceVersion === sourceVersion &&
    ((await isCurrent?.()) ?? true)
  const assertCurrent = async () => {
    signal.throwIfAborted()
    if (!(await current())) {
      throw new Error('Le contexte du relevé de catalogue a changé.')
    }
  }
  try {
    await assertCurrent()
    const key = verifiedAccount ?? (await account(supplier))
    await assertCurrent()
    if (checkpoint.cursor !== null && promotionObservations) {
      await restoreSupplierPromotionCatalogue(
        promotionObservations,
        products,
        supplierId,
        scanId,
        sourceVersion ?? 0,
        key,
        assertCurrent
      )
    }
    const sources = products.sourceStatus(supplierId, key)
    for (let pageNumber = 0; pageNumber < maxCataloguePages; pageNumber += 1) {
      await assertCurrent()
      if (cursor !== null) {
        visited.add(cursorHash(cursor))
      }
      const page = await catalogue(key, cursor, sources)
      await assertCurrent()
      if (page.nextCursor !== null && visited.has(cursorHash(page.nextCursor))) {
        throw new SupplierPaginationError('Le portail répète la même page du catalogue.')
      }
      await products.commitPage(supplierId, scanId, page, key, {
        checksStock: supplier.catalogueStockPublished,
        recordsPrices: supplier.catalogueRecordsPrices
      })
      promotionObservations?.observe(page)
      if (page.missingProducts) {
        report?.({
          code: 'product-unavailable',
          operation: 'catalogue',
          supplierId,
          runId: scanId,
          occurrences: page.missingProducts
        })
      }
      onChange?.(supplierId)
      cursor = page.nextCursor
      if (cursor === null) {
        const result = await state(supplierId)
        if (
          promotionObservations &&
          promotions &&
          result.status === 'complete' &&
          result.runId === scanId &&
          supplier.catalogueSourceVersion === sourceVersion &&
          (await current()) &&
          (await account(supplier)) === key
        ) {
          signal.throwIfAborted()
          if (await current()) {
            await promotions.record(
              supplierId,
              scanId,
              promotionObservations.result(true),
              undefined,
              { sourceVersion: sourceVersion ?? 0, accountKey: key }
            )
            onChange?.(supplierId)
          }
        }
        if (result.status === 'complete' && result.runId === scanId) {
          report?.({
            succeeded: ['catalogue'],
            supplierId,
            startedAt,
            ...(sourceVersion !== undefined && { catalogueSourceVersion: sourceVersion })
          })
        }
        if (result.status === 'partial') {
          report?.({
            code:
              result.partialReason === 'unrecognized-format'
                ? 'incompatible-response'
                : 'partial-coverage',
            operation: 'catalogue',
            supplierId,
            runId: scanId
          })
        }
        return
      }
      await waitForSupplierCataloguePage(catalogue, signal)
    }
    throw new Error('Le relevé a atteint sa limite de pages. Relancez-le pour reprendre.')
  } catch (error) {
    const interrupted = !(await current())
    // A service stop keeps the interruption marker, so the reading resumes once the app starts again.
    const resumable =
      signal.reason instanceof SupplierCatalogueInterrupted &&
      supplier.catalogueSourceVersion === sourceVersion &&
      ((await isCurrent?.()) ?? true)
    const diagnostic = interrupted ? undefined : supplierFailureLog(error)
    if (diagnostic?.code === 'temporary-unavailable') {
      const wait = supplierDocumentRecoveryWait(diagnostic)
      if (wait?.kind === 'until') {
        diagnostic.retryAt = wait.retryAt
      }
    }
    await products.mark(
      supplierId,
      scanId,
      interrupted ? (resumable ? 'interrupted' : 'paused') : 'failed',
      interrupted
        ? null
        : error instanceof SupplierLoginRequired
          ? error.message
          : 'La lecture du catalogue a été interrompue. Tu peux reprendre l’import.',
      diagnostic
    )
    if (diagnostic) {
      report?.({
        ...diagnostic,
        operation: 'catalogue',
        supplierId,
        runId: scanId
      })
    }
  }
}

export async function beginFirstCatalogueImport(
  commerce: Pick<SupplierCommerce, 'state' | 'beginImport'>,
  supplier: SupplierAdapter,
  verifiedAccount?: string
): Promise<void> {
  if (supplier.catalogue && isPegolottiLiveSupplierId(supplier.id)) {
    const current = await commerce.state(supplier.id)
    const legacyPartial =
      current.status === 'partial' &&
      !current.partialReason &&
      current.expectedCount != null &&
      current.expectedCount > 0 &&
      current.inspectedCount === current.expectedCount
    if (current.status === 'idle' || current.status === 'paused' || legacyPartial) {
      await commerce.beginImport(supplier.id, verifiedAccount)
    }
  }
}
