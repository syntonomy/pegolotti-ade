import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { PegolottiInvoiceFocus } from '@/app-shell/pegolotti-navigation-intent'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store'
import {
  isPegolottiLiveSupplierId,
  type PegolottiInvoice,
  type PegolottiSupplierId
} from '../../../../shared/pegolotti'
import type { PegolottiInvoiceReview } from '../../../../shared/pegolotti-invoice-review'
import type { PegolottiInvoiceVersionScope } from '../../../../shared/pegolotti-invoice-versions'

type InvoiceOpenOrigin = 'invoice' | 'invoice-focus' | 'order'
type ScopedInvoiceReview = Extract<PegolottiInvoiceReview, { sourceHash: string }> & {
  profileId: string
}
export type OrderInvoiceError = { invoiceId: string; message: string }
export type OpenedPegolottiInvoice = {
  id: string
  content: string
  page?: number
  document?: PegolottiInvoice
  review?: PegolottiInvoiceReview
  versionScope?: PegolottiInvoiceVersionScope
  openingId: number
}
const invoiceErrorMessage = 'Impossible d’ouvrir ce PDF.'

export function usePegolottiInvoiceOpening(
  api: Pick<NonNullable<Window['api']['pegolotti']>, 'readInvoicePdf'> &
    Partial<
      Pick<NonNullable<Window['api']['pegolotti']>, 'previewInvoiceReview' | 'invoiceRecord'>
    >,
  focus?: PegolottiInvoiceFocus,
  supplierId?: PegolottiSupplierId,
  invoices?: readonly PegolottiInvoice[]
) {
  const [openingInvoice, setOpeningInvoice] = useState<string | null>(null)
  const [invoicePreview, setInvoicePreview] = useState<OpenedPegolottiInvoice | null>(null)
  const [error, setError] = useState<{ invoiceId: string; origin: InvoiceOpenOrigin } | null>(null)
  const openingRequest = useRef(0)
  const openingElement = useRef<HTMLElement | null>(null)
  const mounted = useMountedRef()

  useEffect(
    () =>
      useAppStore.subscribe((state, previous) => {
        if (
          state.activeOrcaProfileId !== previous.activeOrcaProfileId ||
          state.orcaProfileSwitching !== previous.orcaProfileSwitching
        ) {
          openingRequest.current += 1
          openingElement.current = null
          setOpeningInvoice(null)
          setInvoicePreview(null)
          setError(null)
        }
      }),
    []
  )

  async function openInvoice(
    id: string,
    origin: InvoiceOpenOrigin = 'invoice',
    page?: number,
    supplierId?: PegolottiSupplierId,
    reviewRequested: boolean | ScopedInvoiceReview = false
  ): Promise<void> {
    const { activeOrcaProfileId: profileId, orcaProfileSwitching } = useAppStore.getState()
    if (orcaProfileSwitching) {
      return
    }
    const versionScope =
      profileId && isPegolottiLiveSupplierId(supplierId)
        ? { profileId, supplierId, invoiceId: id }
        : undefined
    const knownReview = typeof reviewRequested === 'object' ? reviewRequested : undefined
    if (
      knownReview &&
      (knownReview.profileId !== versionScope?.profileId ||
        knownReview.supplierId !== versionScope?.supplierId ||
        knownReview.invoiceId !== versionScope?.invoiceId)
    ) {
      return
    }
    const request = ++openingRequest.current
    const reviewTarget = reviewRequested ? versionScope : undefined
    const isCurrent = () => {
      const { activeOrcaProfileId, orcaProfileSwitching: switching } = useAppStore.getState()
      return (
        mounted.current &&
        request === openingRequest.current &&
        !switching &&
        profileId === activeOrcaProfileId
      )
    }
    openingElement.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    setOpeningInvoice(id)
    setError(null)
    return await finishPegolottiAction(
      async () => {
        try {
          const review =
            knownReview ??
            (reviewTarget ? await api.previewInvoiceReview?.(reviewTarget) : undefined)
          if (!isCurrent()) {
            return
          }
          const readScope = reviewTarget ?? (origin === 'invoice' ? undefined : versionScope)
          const [content, metadata] = await Promise.all([
            readScope
              ? api.readInvoicePdf(id, {
                  ...readScope,
                  sourceHash: review && 'sourceHash' in review ? review.sourceHash : undefined
                })
              : api.readInvoicePdf(id),
            origin === 'order' && versionScope
              ? api.invoiceRecord?.(versionScope).catch(() => null)
              : undefined
          ])
          if (isCurrent()) {
            setInvoicePreview({
              id,
              content,
              page,
              review,
              versionScope,
              openingId: request,
              document: metadata ?? undefined
            })
          }
        } catch {
          if (isCurrent()) {
            setError({ invoiceId: id, origin })
          }
        }
      },
      () => {
        if (isCurrent()) {
          setOpeningInvoice(null)
        }
      }
    )
  }

  function openInvoiceReview(invoice: PegolottiInvoice): void {
    const { activeOrcaProfileId, orcaProfileSwitching } = useAppStore.getState()
    if (
      activeOrcaProfileId &&
      !orcaProfileSwitching &&
      isPegolottiLiveSupplierId(invoice.supplierId)
    ) {
      void openInvoice(invoice.id, 'invoice', undefined, invoice.supplierId, true)
    }
  }

  const matchingInvoice =
    !!focus &&
    invoices?.some((invoice) => invoice.id === focus.id && invoice.supplierId === supplierId)
  const openFocusedInvoice = useEffectEvent((target: PegolottiInvoiceFocus) => {
    const state = useAppStore.getState()
    if (!state.orcaProfileSwitching && state.activeOrcaProfileId === target.profileId) {
      void openInvoice(
        target.id,
        'invoice-focus',
        target.page,
        supplierId,
        target.mode === 'review'
      )
    }
  })
  useEffect(() => {
    if (matchingInvoice && focus) {
      openFocusedInvoice(focus)
    }
  }, [matchingInvoice, focus])

  return {
    openInvoice,
    openInvoiceReview,
    openingInvoice,
    invoicePreview,
    focusedInvoiceUnavailable: !!focus && !!invoices && !matchingInvoice,
    closeInvoicePreview: () => {
      openingRequest.current += 1
      setOpeningInvoice(null)
      setInvoicePreview(null)
    },
    restoreInvoiceFocus: () => openingElement.current?.focus(),
    invoiceError: error && error.origin !== 'order' ? invoiceErrorMessage : null,
    orderInvoiceError:
      error?.origin === 'order'
        ? { invoiceId: error.invoiceId, message: invoiceErrorMessage }
        : null
  }
}
