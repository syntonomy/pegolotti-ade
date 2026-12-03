import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useEffect, useRef, useState } from 'react'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store'
import type {
  PegolottiInvoiceVersionDocumentRequest,
  PegolottiInvoiceVersionListRequest,
  PegolottiInvoiceVersionPage,
  PegolottiInvoiceVersionScope
} from '../../../../shared/pegolotti-invoice-versions'

export type InvoiceVersionsApi = {
  invoiceVersions?: (
    input: PegolottiInvoiceVersionListRequest
  ) => Promise<PegolottiInvoiceVersionPage>
  readInvoiceVersionPdf?: (input: PegolottiInvoiceVersionDocumentRequest) => Promise<string>
}

export type InvoiceVersion = PegolottiInvoiceVersionPage['items'][number]

type SelectedVersion = { document: InvoiceVersion; content: string }

function profileIsCurrent({ profileId }: PegolottiInvoiceVersionScope): boolean {
  const state = useAppStore.getState()
  return !state.orcaProfileSwitching && state.activeOrcaProfileId === profileId
}

export function usePegolottiInvoiceVersions(
  scope: PegolottiInvoiceVersionScope | undefined,
  { invoiceVersions, readInvoiceVersionPdf }: InvoiceVersionsApi
) {
  const [page, setPage] = useState<PegolottiInvoiceVersionPage>()
  const [pageRequest, requestPage] = useState<{ before?: number }>({})
  const [loadingPage, setLoadingPage] = useState(false)
  const [pageFailed, setPageFailed] = useState(false)
  const [version, setVersion] = useState<SelectedVersion | null>(null)
  const [opening, setOpening] = useState(false)
  const [documentFailed, setDocumentFailed] = useState(false)
  const documentRequest = useRef(0)
  const mounted = useMountedRef()

  useEffect(() => {
    if (!scope || !invoiceVersions || !readInvoiceVersionPdf || !profileIsCurrent(scope)) {
      return
    }
    const { before } = pageRequest
    let current = true
    setLoadingPage(true)
    setPageFailed(false)
    void invoiceVersions({ ...scope, ...(before === undefined ? {} : { before }) }).then(
      (result) => {
        if (current && profileIsCurrent(scope)) {
          setPage((previous) =>
            previous && before !== undefined
              ? { ...result, items: [...previous.items, ...result.items] }
              : result
          )
          setLoadingPage(false)
        }
      },
      () => {
        if (current && profileIsCurrent(scope)) {
          setPageFailed(true)
          setLoadingPage(false)
        }
      }
    )
    return () => {
      current = false
    }
  }, [invoiceVersions, pageRequest, readInvoiceVersionPdf, scope])

  async function openVersion(document: InvoiceVersion): Promise<void> {
    if (!scope || !readInvoiceVersionPdf || !profileIsCurrent(scope)) {
      return
    }
    const request = ++documentRequest.current
    const isCurrent = () =>
      mounted.current && request === documentRequest.current && profileIsCurrent(scope)
    setOpening(true)
    setDocumentFailed(false)
    await finishPegolottiAction(
      async () => {
        try {
          const content = await readInvoiceVersionPdf({ ...scope, versionId: document.id })
          if (isCurrent()) {
            setVersion({ document, content })
          }
        } catch {
          if (isCurrent()) {
            setDocumentFailed(true)
          }
        }
      },
      () => {
        if (isCurrent()) {
          setOpening(false)
        }
      }
    )
  }

  const nextBefore = page?.nextBefore
  return {
    items: page?.items ?? [],
    version,
    loadingPage,
    pageFailed,
    opening,
    documentFailed,
    openVersion,
    openOriginal: () => {
      documentRequest.current += 1
      setVersion(null)
      setOpening(false)
      setDocumentFailed(false)
    },
    loadMore: nextBefore != null ? () => requestPage({ before: nextBefore }) : undefined,
    retryPage: () => requestPage({ ...pageRequest })
  }
}
