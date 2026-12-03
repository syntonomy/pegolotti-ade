import { useEffect, useState } from 'react'
import type { PegolottiInvoiceDocumentaryNet } from '../../../../shared/pegolotti-invoice-relations'
import type { PegolottiInvoiceVersionScope } from '../../../../shared/pegolotti-invoice-versions'
import { formatPegolottiAmount } from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

function amount(cents: number, currency: string): string {
  if (currency === 'EUR') {
    return formatPegolottiAmount(cents)
  }
  return new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(cents / 100)
}

export function PegolottiInvoiceDocumentaryNet({
  scope,
  read,
  revision,
  includeSingle
}: {
  scope: PegolottiInvoiceVersionScope
  read: (scope: PegolottiInvoiceVersionScope) => Promise<PegolottiInvoiceDocumentaryNet>
  revision: number
  includeSingle: boolean
}) {
  const t = useTranslate()
  const [view, setView] = useState<{
    scope: PegolottiInvoiceVersionScope
    revision: number
    result: PegolottiInvoiceDocumentaryNet | null
  }>()

  useEffect(() => {
    let current = true
    void read(scope).then(
      (result) => {
        if (current) {
          setView({ scope, revision, result })
        }
      },
      () => {
        if (current) {
          setView({ scope, revision, result: null })
        }
      }
    )
    return () => {
      current = false
    }
  }, [read, revision, scope])

  const result = view?.scope === scope && view.revision === revision ? view.result : undefined
  if (result === undefined || (result && result.documentCount < 2 && !includeSingle)) {
    return null
  }
  return (
    <section
      aria-label={t('pegolotti.invoices.c36739b67bc1', 'Document net excluding tax')}
      className="space-y-2 rounded-md border border-border p-3"
    >
      <h3 className="text-sm font-semibold">
        {t('pegolotti.invoices.c36739b67bc1', 'Document net excluding tax')}
      </h3>
      {result === null ? (
        <p className="text-xs text-muted-foreground" role="status">
          {t('pegolotti.invoices.567e568302da', 'Amounts unavailable.')}
        </p>
      ) : (
        result.totals.map((total) => {
          const {
            currency,
            purchaseHtCents,
            creditHtCents,
            netDocumentaryHtCents,
            unknownDocumentIds
          } = total
          return currency ? (
            <div className="space-y-1 text-xs" key={currency}>
              <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1">
                {(netDocumentaryHtCents !== null ||
                  purchaseHtCents !== 0 ||
                  creditHtCents !== 0) && (
                  <>
                    <dt>{t('pegolotti.invoices.88a240171563', 'Current invoices')}</dt>
                    <dd className="text-right tabular-nums">{amount(purchaseHtCents, currency)}</dd>
                    <dt>{t('pegolotti.invoices.6c3d80d87e6b', 'Linked credit notes')}</dt>
                    <dd className="text-right tabular-nums">
                      {amount(creditHtCents === 0 ? 0 : -creditHtCents, currency)}
                    </dd>
                  </>
                )}
                <dt className="font-medium">
                  {t('pegolotti.invoices.a705ca5a7595', 'Net of linked documents')}
                </dt>
                <dd className="text-right font-medium tabular-nums">
                  {netDocumentaryHtCents === null
                    ? t('pegolotti.invoices.ae0afb9c5050', 'To verify')
                    : amount(netDocumentaryHtCents, currency)}
                </dd>
              </dl>
              {unknownDocumentIds.length > 0 && (
                <p className="text-muted-foreground">
                  {unknownDocumentIds.length}{' '}
                  {unknownDocumentIds.length === 1
                    ? t('pegolotti.invoices.7c55e503cac1', 'document to verify')
                    : t('pegolotti.invoices.8c82b4943db8', 'documents to verify')}
                </p>
              )}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground" key="currency-unknown">
              {t('pegolotti.invoices.f01ba725874b', 'Currency to verify.')}
            </p>
          )
        })
      )}
    </section>
  )
}
