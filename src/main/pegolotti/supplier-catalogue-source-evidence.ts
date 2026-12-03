export type VerifiedCatalogueSourceAbsence = Readonly<{
  sourceUrl: string
  accountKey: string
  status: 404 | 410
}>

export type SupplierCatalogueSourceStatus = {
  check(sourceUrl: string): 'first' | 'wait' | 'retry' | Promise<'first' | 'wait' | 'retry'>
  unavailable(proof: VerifiedCatalogueSourceAbsence): void | Promise<void>
  available(sourceUrl: string): void | Promise<void>
}

export function supplierCatalogueSourceUrl(value: string | null | undefined): string | null {
  if (!value) {
    return null
  }
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password) {
      return null
    }
    url.search = ''
    url.hash = ''
    return url.href
  } catch {
    return null
  }
}

export async function readVerifiedCatalogueSourceAbsence(
  response: Response,
  requested: URL | null,
  expectedAccount: string | undefined,
  readAccount: (html: string) => string | null
): Promise<VerifiedCatalogueSourceAbsence | null> {
  const { status } = response
  if (
    !requested ||
    !expectedAccount ||
    response.redirected ||
    response.url !== requested.href ||
    supplierCatalogueSourceUrl(requested.href) !== requested.href ||
    (status !== 404 && status !== 410) ||
    !response.headers.get('content-type')?.toLowerCase().startsWith('text/html')
  ) {
    return null
  }
  const accountKey = readAccount(await response.text())
  return accountKey === expectedAccount ? { sourceUrl: requested.href, accountKey, status } : null
}
