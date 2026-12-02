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
  if (citation.kind === 'invoice_report') {
    return (
      <>
        {citation.period
          ? `Rapport de factures du ${formatPegolottiDate(citation.period.start)} au ${formatPegolottiDate(citation.period.end)}`
          : 'Rapport de factures'}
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
        (citation.kind === 'agreement' ? 'Accord fournisseur' : 'Conditions de l’offre')}{' '}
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
  return (
    <details className="border-t border-border pt-2">
      <summary className="cursor-pointer font-medium">Conditions appliquées</summary>
      <p className="mt-2 text-muted-foreground">
        {declaration
          ? `${declaration.example ? 'Exemple fictif' : 'Conditions confirmées'} · Révision ${declaration.revision} du ${formatPegolottiDate(declaration.updatedAt)}`
          : `Accord version ${proof?.agreementVersion}`}
        {proof?.effectiveFrom && ` · Depuis le ${formatPegolottiDate(proof.effectiveFrom)}`}
        {proof?.effectiveUntil && ` · Jusqu’au ${formatPegolottiDate(proof.effectiveUntil)}`}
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
                    {formatPegolottiAmount(rule.amountHtEur * 100)} HT
                  </span>
                )}
                {rule.minimumHtEur !== undefined && (
                  <span className="tabular-nums">
                    Seuil {formatPegolottiAmount(rule.minimumHtEur * 100)} HT atteint
                  </span>
                )}
              </div>
              <p className="text-muted-foreground">
                {rule.basis === 'gross' ? 'Assiette brute HT' : 'Assiette nette HT'}
                {rule.basisHtEur !== undefined &&
                  ` · ${formatPegolottiAmount(rule.basisHtEur * 100)}`}
                {rule.ratePercent ? ` · ${rate.format(rule.ratePercent)} %` : ''}
                {rule.stacking === 'exclusive' && ' · Règle retenue dans son groupe exclusif'}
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
