import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCatalogueState } from '../../shared/pegolotti-catalogue'
import type { SupplierCatalogueProducts } from './supplier-commerce'
import { SupplierLoginRequired, type SupplierAdapter } from './supplier-adapter'
import type { PegolottiLogReporter } from './pegolotti-logs'
import { SupplierPaginationError, supplierFailureLog } from './supplier-failure-log'

const pageSpacingMs = 750
const maxCataloguePages = 20_000

export async function scanSupplierCatalogue({
  supplierId,
  supplier,
  catalogue,
  checkpoint,
  signal,
  verifiedAccount,
  products,
  account,
  state,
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
  onChange?: (supplierId: PegolottiLiveSupplierId) => void
  report?: PegolottiLogReporter
}): Promise<void> {
  const { scanId } = checkpoint
  let cursor = checkpoint.cursor
  const visited = new Set<string>()
  const cursorHash = (value: string) => createHash('sha256').update(value).digest('base64url')
  try {
    signal.throwIfAborted()
    const key = verifiedAccount ?? (await account(supplier))
    const sources = products.sourceStatus(supplierId, key)
    for (let pageNumber = 0; pageNumber < maxCataloguePages; pageNumber += 1) {
      signal.throwIfAborted()
      if (cursor !== null) {
        visited.add(cursorHash(cursor))
      }
      const page = await catalogue(key, cursor, sources)
      signal.throwIfAborted()
      if (page.nextCursor !== null && visited.has(cursorHash(page.nextCursor))) {
        throw new SupplierPaginationError('Le portail répète la même page du catalogue.')
      }
      await products.commitPage(supplierId, scanId, page, key, supplier.catalogueStockPublished)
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
      await delay(pageSpacingMs, undefined, { signal })
    }
    throw new Error('Le relevé a atteint sa limite de pages. Relancez-le pour reprendre.')
  } catch (error) {
    const diagnostic = signal.aborted ? undefined : supplierFailureLog(error)
    await products.mark(
      supplierId,
      scanId,
      signal.aborted ? 'paused' : 'failed',
      signal.aborted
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
