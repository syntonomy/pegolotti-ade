import { ArrowRight, ChartNoAxesCombined } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { PegolottiInvoicePreview } from '@/components/pegolotti/PegolottiInvoicePreview'
import { PegolottiPriceDocumentLink } from '@/components/pegolotti/PegolottiPriceDocumentLink'
import {
  formatPegolottiDate,
  formatPegolottiUnitPrice,
  pegolottiPriceSourceLabels
} from '@/components/pegolotti/pegolotti-format'
import { usePegolottiInvoiceOpening } from '@/components/pegolotti/use-pegolotti-invoice-opening'
import type { InvoiceVersionsApi } from '@/components/pegolotti/use-pegolotti-invoice-versions'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { useAppStore } from '@/store'
import type { PegolottiPriceDocument } from '../../../../../shared/pegolotti'
import type { PegolottiSupplierChatResult } from '../../../../../shared/pegolotti-supplier-chat'
import { useTranslate } from '@/i18n/use-translate'

export function NativeChatPegolottiPriceHistoryCard({
  result,
  api
}: {
  result: Extract<PegolottiSupplierChatResult, { kind: 'price-history' | 'document-price-history' }>
  api: Pick<NonNullable<Window['api']['pegolotti']>, 'readInvoicePdf'> & InvoiceVersionsApi
}): React.JSX.Element {
  const t = useTranslate()
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const invoiceActions = usePegolottiInvoiceOpening(api)
  const { supplierId, supplierName } = result
  const documentPrice = result.kind === 'document-price-history' ? result : undefined
  const portalPrice = result.kind === 'price-history' ? result : undefined
  const current = result.kind === 'price-history' ? result.current : result
  const details = [
    portalPrice?.current.variant,
    current.unit,
    documentPrice?.document.billingUnit,
    current.packaging !== current.unit && current.packaging,
    current.taxBasis ?? 'HT/TTC non précisé'
  ]
    .filter(Boolean)
    .join(' · ')
  const points: {
    key: string
    date: string
    amountMicros: number
    document?: PegolottiPriceDocument
  }[] =
    result.kind === 'document-price-history'
      ? [
          {
            key: 'previous',
            date: result.previousDocument.date,
            amountMicros: result.previousAmountMicros,
            document: result.previousDocument
          },
          {
            key: 'current',
            date: result.document.date,
            amountMicros: result.amountMicros,
            document: result.document
          }
        ]
      : [result.previous, result.current].flatMap((point) =>
          point
            ? [
                {
                  key: String(point.revision),
                  date: point.observedAt,
                  amountMicros: point.amountCents * 10_000
                }
              ]
            : []
        )
  const preview = invoiceActions.invoicePreview
  const previewTitle = points.find((point) => point.document?.id === preview?.id)?.document?.label
  const source = documentPrice?.source

  function openProof(): void {
    if (!profileId) {
      return
    }
    const priceFocus =
      result.kind === 'document-price-history'
        ? {
            profileId,
            supplierId,
            source: result.source,
            documentId: result.document.id,
            line: result.document.line
          }
        : {
            profileId,
            supplierId,
            reference: result.current.reference,
            revision: result.current.revision
          }
    requestPegolottiNavigation({ destination: 'prices', supplierId, priceFocus })
  }

  return (
    <Card className="gap-0 border-border py-0 shadow-none">
      <CardHeader className="flex items-center gap-2.5 border-b px-4 py-3">
        <ChartNoAxesCombined aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <h2 className="text-sm font-semibold wrap-anywhere">{current.name}</h2>
          <p className="text-xs text-muted-foreground wrap-anywhere">
            {[
              supplierName,
              current.reference && `Réf. ${current.reference}`,
              source ? pegolottiPriceSourceLabels[source] : 'Prix du portail'
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
      </CardHeader>
      <CardContent className="space-y-2.5 px-4 py-3 text-sm">
        <p className="text-xs text-muted-foreground wrap-anywhere">{details}</p>
        <dl className="space-y-2">
          {points.map((point) => (
            <div key={point.key} className="flex flex-wrap justify-between gap-x-3">
              <dt>
                <time dateTime={point.date}>{formatPegolottiDate(point.date)}</time>
                {source && point.document && (
                  <PegolottiPriceDocumentLink
                    source={source}
                    supplierId={supplierId}
                    document={point.document}
                    openingInvoice={invoiceActions.openingInvoice}
                    openInvoice={(id, page) =>
                      void invoiceActions.openInvoice(id, 'invoice', page, supplierId)
                    }
                  />
                )}
              </dt>
              <dd className="font-medium tabular-nums">
                {formatPegolottiUnitPrice(point.amountMicros)}
              </dd>
            </div>
          ))}
        </dl>
        {points.length === 1 && (
          <p className="text-xs text-muted-foreground">
            {t('pegolotti.prices.4007e0670205', 'No comparable earlier collection.')}
          </p>
        )}
        {portalPrice?.incompatible && (
          <p className="text-xs text-muted-foreground">
            {t(
              'pegolotti.prices.3de0e6771d59',
              'Earlier collections differ in format, variant, unit or tax basis.'
            )}
          </p>
        )}
        {invoiceActions.invoiceError && (
          <p role="alert" className="text-xs text-destructive">
            {invoiceActions.invoiceError}
          </p>
        )}
        {points.length > 1 && profileId && (
          <Button size="xs" variant="ghost" onClick={openProof}>
            {t('pegolotti.prices.331aab5a1b09', 'View in Price Tracking')}{' '}
            <ArrowRight aria-hidden="true" />
          </Button>
        )}
      </CardContent>
      {source === 'invoice' && (
        <PegolottiInvoicePreview
          invoice={preview}
          title={previewTitle ?? t('pegolotti.prices.c046371dffc8', 'Invoice PDF')}
          api={api}
          onClose={invoiceActions.closeInvoicePreview}
          onRestoreFocus={invoiceActions.restoreInvoiceFocus}
        />
      )}
    </Card>
  )
}
