import { useEffect, useState } from 'react'
import type { PegolottiInvoiceDocumentaryNet } from '../../../../shared/pegolotti-invoice-relations'
import type { PegolottiInvoiceVersionScope } from '../../../../shared/pegolotti-invoice-versions'
import { formatPegolottiAmount } from './pegolotti-format'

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
      aria-label="Net documentaire HT"
      className="space-y-2 rounded-md border border-border p-3"
    >
      <h3 className="text-sm font-semibold">Net documentaire HT</h3>
      {result === null ? (
        <p className="text-xs text-muted-foreground" role="status">
          Montants indisponibles.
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
                    <dt>Factures courantes</dt>
                    <dd className="text-right tabular-nums">{amount(purchaseHtCents, currency)}</dd>
                    <dt>Avoirs rattachés</dt>
                    <dd className="text-right tabular-nums">
                      {amount(creditHtCents === 0 ? 0 : -creditHtCents, currency)}
                    </dd>
                  </>
                )}
                <dt className="font-medium">Net des pièces liées</dt>
                <dd className="text-right font-medium tabular-nums">
                  {netDocumentaryHtCents === null
                    ? 'À vérifier'
                    : amount(netDocumentaryHtCents, currency)}
                </dd>
              </dl>
              {unknownDocumentIds.length > 0 && (
                <p className="text-muted-foreground">
                  {unknownDocumentIds.length}{' '}
                  {unknownDocumentIds.length === 1 ? 'pièce à vérifier' : 'pièces à vérifier'}
                </p>
              )}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground" key="currency-unknown">
              Devise à vérifier.
            </p>
          )
        })
      )}
    </section>
  )
}
