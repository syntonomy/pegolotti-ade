import type { WebContents } from 'electron'
import { captureSupplierPortalNetwork } from './supplier-portal-network-capture'
import { currentPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import { connectorObservedPath, isConnectorReadPath } from './connector-portal-route-policy'
import { supplierObservationResourceUrl } from './supplier-portal-observation-data'
import { SupplierPortalContractError, SupplierPortalHttpError } from './supplier-failure-log'
import { SupplierLoginRequired } from './supplier-adapter'

type OpenPage = (
  url: string,
  signal: AbortSignal,
  beforeOpen: (contents: WebContents) => Promise<() => void>,
  assertCurrent: () => void
) => Promise<{ contents: WebContents; close: () => void }>

export async function readSupplierRenderedNetwork<T>(
  origin: string,
  pagePath: string,
  responsePath: string,
  lifetime: AbortSignal,
  open: OpenPage,
  project: (value: unknown) => T
): Promise<T> {
  const signal = AbortSignal.any([lifetime, AbortSignal.timeout(20_000)])
  const authorities = currentPegolottiDatabaseAuthority()
  const current = () => {
    signal.throwIfAborted()
    for (const authority of authorities) {
      authority()
    }
  }
  const refuse = () =>
    new SupplierPortalContractError('La lecture rendue du portail est indisponible ou ambiguë.')
  current()
  if (
    [pagePath, responsePath].some(
      (path) => connectorObservedPath(path, origin) !== path || !isConnectorReadPath(path)
    )
  ) {
    throw refuse()
  }
  const destination = new URL(pagePath, origin).href
  let capture: Awaited<ReturnType<typeof captureSupplierPortalNetwork>> | undefined
  let page: Awaited<ReturnType<OpenPage>> | undefined
  const values: T[] = []
  let rejectedStatus: number | undefined
  let loginRequired = false
  try {
    page = await open(
      destination,
      signal,
      async (contents) => {
        capture = await captureSupplierPortalNetwork(contents, {
          allowed: (value) => {
            const url = supplierObservationResourceUrl(value)
            return url?.origin === origin && url.pathname === responsePath
          },
          assertCurrent: current,
          maximumBodyBytes: 8 * 1024 * 1024,
          maximumResponses: 2,
          accepts: ({ status }) => {
            if (status !== 200) {
              rejectedStatus = status
              return false
            }
            return true
          },
          consume: ({ mime }, body) => {
            current()
            if (!/^application\/(?:[\w.+-]+\+)?json$/i.test(mime)) {
              throw refuse()
            }
            try {
              values.push(project(JSON.parse(body)))
            } catch (error) {
              loginRequired ||= error instanceof SupplierLoginRequired
              throw error
            }
            current()
          }
        })
        return () => capture?.close()
      },
      current
    )
    current()
    const result = await capture!.settle(signal)
    current()
    if (loginRequired || rejectedStatus === 401) {
      throw new SupplierLoginRequired('Reconnecte le compte sur le portail fournisseur.')
    }
    if (rejectedStatus !== undefined) {
      throw new SupplierPortalHttpError('Le portail a refusé la lecture rendue.', rejectedStatus)
    }
    if (
      page.contents.getURL() !== destination ||
      result.unavailableResponses ||
      result.truncated ||
      values.length !== 1
    ) {
      throw refuse()
    }
    return values[0]!
  } finally {
    values.length = 0
    capture?.close()
    page?.close()
  }
}
