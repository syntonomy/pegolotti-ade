import type {
  PegolottiBasketLine,
  PegolottiBasketSupplierQuote
} from '../../../../shared/pegolotti-basket'
import type {
  PegolottiAppliedCommercialRule,
  PegolottiBasketConditionProof as ConditionProof,
  PegolottiCommercialCitation
} from '../../../../shared/pegolotti-basket-conditions'
import {
  formatPegolottiAmount,
  formatPegolottiDate,
  formatPegolottiDeclaredAnnualRebate
} from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

const names: Record<PegolottiAppliedCommercialRule['kind'], string> = {
  fee: 'Frais',
  discount: 'Remise immédiate',
  minimum: 'Minimum de commande',
  deferred_credit: 'Crédit différé estimé',
  incremental_rebate: 'Ristourne annuelle estimée pour ce panier'
}
const rate = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6 })

function totalContribution(rule: PegolottiAppliedCommercialRule): string | undefined {
  if (rule.kind === 'fee') {
    return 'Ajoutés au montant fournisseur HT.'
  }
  if (rule.kind === 'discount') {
    return 'Déduite du montant fournisseur HT.'
  }
  if (rule.includedInEconomic !== undefined) {
    return rule.includedInEconomic
      ? 'Pris en compte dans le coût économique.'
      : 'Hors du coût économique.'
  }
  return undefined
}

function Citation({ citation }: { citation: PegolottiCommercialCitation }): React.JSX.Element {
  const t = useTranslate()
  if (citation.kind === 'invoice_report') {
    return (
      <>
        {citation.period
          ? t('pegolotti.baskets.11dbc6000abe', 'Invoice report from {{value0}} to {{value1}}', {
              value0: formatPegolottiDate(citation.period.start),
              value1: formatPegolottiDate(citation.period.end)
            })
          : t('pegolotti.baskets.082bddfd8c73', 'Invoice report')}
      </>
    )
  }
  const documentLabels =
    citation.kind === 'agreement' && citation.documents?.length
      ? [
          ...new Set(
            citation.documents.map(
              (document) =>
                document.source?.fileName ??
                (document.kind === 'amendment' ? 'Avenant déclaré' : 'Accord déclaré')
            )
          )
        ].join(', ')
      : null
  return (
    <>
      {documentLabels ??
        (citation.kind === 'agreement'
          ? t('pegolotti.baskets.a8e89e440028', 'Supplier agreement')
          : t('pegolotti.baskets.1e7b34565c0d', 'Offer terms'))}{' '}
      · <q>{citation.excerpt}</q>
    </>
  )
}

export function PegolottiBasketConditionProof({
  proof,
  lines,
  declaration
}: {
  proof?: ConditionProof
  lines: readonly PegolottiBasketLine[]
  declaration?: PegolottiBasketSupplierQuote['declaredConditions']
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <details className="border-t border-border pt-2">
      <summary className="cursor-pointer font-medium">
        {t('pegolotti.baskets.1de36d904c5e', 'Applied terms')}
      </summary>
      <p className="mt-2 text-muted-foreground">
        {declaration?.observedOnPortal
          ? t(
              'pegolotti.baskets.portalObservedTerms',
              'Terms read on the supplier portal. Declare your own terms in Suppliers to add your discounts.'
            )
          : declaration
            ? t(
                'pegolotti.baskets.e0db723724ec',
                '{{value0}} · Revision {{value1}} on {{value2}}',
                {
                  value0: declaration.example ? 'Exemple fictif' : 'Conditions confirmées',
                  value1: declaration.revision,
                  value2: formatPegolottiDate(declaration.updatedAt)
                }
              )
            : t('pegolotti.baskets.31d25ee1c7f7', 'Agreement version {{value0}}', {
                value0: proof?.agreementVersion
              })}
        {proof?.effectiveFrom &&
          t('pegolotti.baskets.1fb79b9231c7', ' · Since {{value0}}', {
            value0: formatPegolottiDate(proof.effectiveFrom)
          })}
        {proof?.effectiveUntil &&
          t('pegolotti.baskets.18c2787cb860', ' · Until {{value0}}', {
            value0: formatPegolottiDate(proof.effectiveUntil)
          })}
        {proof?.contractSource && ` · ${proof.contractSource.fileName}`}
      </p>
      {declaration?.summary && (
        <p className="mt-2 whitespace-pre-wrap wrap-anywhere">{declaration.summary}</p>
      )}
      {declaration?.annualRebateDetails && (
        <p className="mt-2 text-muted-foreground">
          {formatPegolottiDeclaredAnnualRebate({
            status: 'declared',
            ...declaration.annualRebateDetails
          })}
        </p>
      )}
      <ul className="mt-2 divide-y divide-border">
        {proof?.rules.map((rule, index) => {
          const product =
            rule.product && lines.find(({ productId }) => productId === rule.product?.productId)
          const contribution = totalContribution(rule)
          return (
            <li key={`${rule.ruleId}:${index}`} className="space-y-1 py-2">
              <div className="flex flex-wrap justify-between gap-2 font-medium">
                <span>
                  {names[rule.kind]}
                  {product && ` · ${product.productName}`}
                </span>
                {rule.kind !== 'minimum' && (
                  <span className="tabular-nums">
                    {formatPegolottiAmount(rule.amountHtEur * 100)}{' '}
                    {t('pegolotti.baskets.325fe23fc937', 'Excl. tax')}
                  </span>
                )}
                {rule.minimumHtEur !== undefined && (
                  <span className="tabular-nums">
                    {t('pegolotti.baskets.a79bb3254da0', 'Threshold')}{' '}
                    {formatPegolottiAmount(rule.minimumHtEur * 100)}{' '}
                    {t('pegolotti.baskets.75f7549d1566', 'Excl. tax reached')}
                  </span>
                )}
              </div>
              <p className="text-muted-foreground">
                {rule.basis === 'gross'
                  ? t('pegolotti.baskets.bc2d8d7dc91c', 'Gross base excluding tax')
                  : t('pegolotti.baskets.d2dd34d43261', 'Net base excluding tax')}
                {rule.basisHtEur !== undefined &&
                  ` · ${formatPegolottiAmount(rule.basisHtEur * 100)}`}
                {rule.ratePercent ? ` · ${rate.format(rule.ratePercent)} %` : ''}
                {rule.stacking === 'exclusive' &&
                  t('pegolotti.baskets.0d347d0c04c1', ' · Rule selected in its exclusive group')}
                {contribution && ` · ${contribution}`}
              </p>
              <ul className="space-y-1 text-muted-foreground">
                {rule.citations.map((citation) => (
                  <li key={citation.id}>
                    <Citation citation={citation} />
                  </li>
                ))}
              </ul>
            </li>
          )
        })}
      </ul>
    </details>
  )
}
