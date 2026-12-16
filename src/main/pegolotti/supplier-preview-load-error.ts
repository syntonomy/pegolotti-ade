export type SupplierPreviewLoadFailure = 'navigated-away' | 'closed' | 'renderer-gone' | 'not-ready'

/** Why a hidden page did not open; `target` is host and path only. */
export class SupplierPreviewLoadError extends Error {
  constructor(
    supplierName: string,
    readonly code: SupplierPreviewLoadFailure,
    readonly target?: { host: string; path: string }
  ) {
    super(`Le catalogue ${supplierName} ne s’est pas ouvert.`)
  }
}
