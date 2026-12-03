import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import {
  isPegolottiLiveSupplierId,
  type PegolottiExplainablePrice,
  type PegolottiInvoice,
  type PegolottiPriceRow
} from '../../../../shared/pegolotti'
import { PegolottiInvoicePdfButton } from './PegolottiInvoicePdfButton'
import { PegolottiAgentButton } from './PegolottiAgentButton'
import { PegolottiChatButton } from './PegolottiChatButton'
import { isPegolottiInvoiceReviewable } from '../../../../shared/pegolotti-invoice-review'
import {
  formatPegolottiAmount,
  formatPegolottiInvoiceTitle,
  formatPegolottiUnitPrice
} from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

export const invoiceAnalysisLabels: Record<
  NonNullable<PegolottiInvoice['analysisStatus']>,
  string
> = {
  complete: 'Lecture terminée',
  partial: 'Lecture partielle',
  unavailable: 'Lecture indisponible'
}

const invoiceDocumentLabels = {
  replaced: 'Pièce remplacée',
  'relation-to-review': 'Rattachement à vérifier',
  'credit-to-link': 'Avoir à rapprocher',
  'credit-linked': 'Avoir rattaché'
} satisfies Record<NonNullable<PegolottiInvoice['documentState']>, string>

const pricePercent = new Intl.NumberFormat('fr-FR', {
  style: 'percent',
  signDisplay: 'exceptZero',
  maximumFractionDigits: 2
})

export function InvoiceDocumentState({ state }: { state: PegolottiInvoice['documentState'] }) {
  if (!state) {
    return null
  }
  return (
    <Badge variant={state === 'replaced' || state === 'credit-linked' ? 'outline' : 'warning'}>
      {invoiceDocumentLabels[state]}
    </Badge>
  )
}

export function PriceMovement({ price }: { price: PegolottiPriceRow }): React.JSX.Element {
  const t = useTranslate()
  if (price.previousAmountCents === null) {
    return (
      <span className="text-xs text-muted-foreground">
        {t('pegolotti.desktop.018a82319afc', 'First collection')}
      </span>
    )
  }

  const [amount, previousAmount] =
    'amountMicros' in price
      ? [price.amountMicros, price.previousAmountMicros]
      : [price.amountCents, price.previousAmountCents]
  const delta = amount - previousAmount
  if (delta === 0) {
    return (
      <span className="text-xs text-muted-foreground">
        {t('pegolotti.desktop.6725006bdce1', 'Stable')}
      </span>
    )
  }

  const Icon = delta > 0 ? ArrowUpRight : ArrowDownRight
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium tabular-nums ${delta > 0 ? 'bg-destructive/10 text-destructive' : 'bg-status-success-background text-status-success'}`}
    >
      <Icon aria-hidden="true" className="size-3.5" />
      <span className="sr-only">
        {delta > 0
          ? t('pegolotti.desktop.be58f1aea40b', 'Increase of ')
          : t('pegolotti.desktop.d24bea4bacf4', 'Decrease of ')}
      </span>
      {'amountMicros' in price
        ? formatPegolottiUnitPrice(delta, true)
        : formatPegolottiAmount(delta, true)}
      {previousAmount > 0 && <span>({pricePercent.format(delta / previousAmount)})</span>}
    </span>
  )
}

export type PegolottiPriceAssistant =
  | {
      prepare: NonNullable<Window['api']['pegolotti']>['prepareVariationAssistant']
      onOpened: () => void
    }
  | { open: (price: PegolottiExplainablePrice) => void }

export function ExplainPriceVariation({
  price,
  priceAssistant
}: {
  price: PegolottiPriceRow
  priceAssistant?: PegolottiPriceAssistant
}): React.JSX.Element | null {
  const t = useTranslate()
  const { previousAmountCents, supplierId } = price
  if (
    !priceAssistant ||
    !isPegolottiLiveSupplierId(supplierId) ||
    previousAmountCents === null ||
    ('amountMicros' in price
      ? price.previousAmountMicros === price.amountMicros
      : previousAmountCents === price.amountCents)
  ) {
    return null
  }

  if ('open' in priceAssistant) {
    return (
      <PegolottiChatButton
        label={t('pegolotti.desktop.87bac389c3ee', 'Discuss this change')}
        onClick={() => priceAssistant.open({ ...price, previousAmountCents })}
      />
    )
  }
  return (
    <PegolottiAgentButton
      name="Parler de cette variation à l’Agent Veille"
      iconOnly
      prepare={() => {
        const profileId = useAppStore.getState().activeOrcaProfileId
        if (!profileId) {
          throw new Error('Profil Pegolotti indisponible.')
        }
        if ('anchor' in price) {
          return priceAssistant.prepare({
            ...price.anchor,
            profileId,
            supplierId,
            observedAt: price.observedAt
          })
        }
        if ('document' in price) {
          return priceAssistant.prepare({
            profileId,
            supplierId,
            source: price.source,
            documentId: price.document.id,
            line: price.document.line
          })
        }
        return priceAssistant.prepare({
          profileId,
          supplierId,
          reference: price.reference,
          observedAt: price.observedAt,
          ...('revision' in price && { revision: price.revision })
        })
      }}
      onOpened={priceAssistant.onOpened}
    />
  )
}

export type PegolottiInvoiceActions = {
  openInvoice: (id: string, page?: number) => void
  openingInvoice: string | null
  onInspectInvoice?: (invoice: PegolottiInvoice) => void
  onReviewInvoice?: (invoice: PegolottiInvoice) => void
  renderInvoiceAction?: (invoice: PegolottiInvoice) => ReactNode
}

export function InvoiceActions({
  invoice,
  openInvoice,
  openingInvoice,
  onInspectInvoice,
  onReviewInvoice,
  renderInvoiceAction
}: PegolottiInvoiceActions & { invoice: PegolottiInvoice }): React.JSX.Element {
  const t = useTranslate()
  const invoiceTitle = formatPegolottiInvoiceTitle(invoice)
  const review =
    onReviewInvoice && isPegolottiInvoiceReviewable(invoice.analysisStatus)
      ? onReviewInvoice
      : undefined
  return (
    <>
      {review ? (
        <Button
          variant="ghost"
          size="xs"
          disabled={openingInvoice !== null}
          aria-label={t('pegolotti.desktop.a97fdd653c79', 'Review invoice {{value0}}', {
            value0: invoiceTitle
          })}
          onClick={() => review(invoice)}
        >
          {openingInvoice === invoice.id
            ? t('pegolotti.desktop.58cc16fd0ea1', 'Reviewing…')
            : t('pegolotti.desktop.2ce27865694e', 'Review invoice')}
        </Button>
      ) : (
        onInspectInvoice && (
          <PegolottiChatButton
            label={t('pegolotti.desktop.e6fc25a2ee74', 'Verify invoice {{value0}}', {
              value0: invoiceTitle
            })}
            onClick={() => onInspectInvoice(invoice)}
          />
        )
      )}
      {renderInvoiceAction ? (
        renderInvoiceAction(invoice)
      ) : (
        <PegolottiInvoicePdfButton
          invoiceId={invoice.id}
          accessibilityLabel={t('pegolotti.desktop.50012293e014', 'Open invoice PDF {{value0}}', {
            value0: invoiceTitle
          })}
          openingInvoice={openingInvoice}
          onOpenInvoice={openInvoice}
        />
      )}
    </>
  )
}
