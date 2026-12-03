import type {
  PegolottiRecipeArchiveDetail,
  PegolottiRecipeCost,
  PegolottiRecipePreparationIssue
} from '../../../../shared/pegolotti-recipe-archive'
import type { PegolottiStoreUnit } from '../../../../shared/pegolotti-restaurant-store'

import { formatPegolottiAmount, formatPegolottiStockQuantity } from './pegolotti-format'
import { restaurantUnitLabels } from './PegolottiStoreSelect'
import { useTranslate } from '@/i18n/use-translate'

const issueMessages: Record<PegolottiRecipePreparationIssue['reason'], string> = {
  'wrong-target': 'Relis la version actuelle de la fiche.',
  'invalid-portions': 'Le nombre de portions de départ doit être documenté.',
  'unconfirmed-recipe': 'La fiche doit être confirmée.',
  'missing-ingredients': 'Aucun ingrédient renseigné.',
  'optional-ingredient': 'Ingrédient facultatif à préciser dans la fiche.',
  'sub-preparation-unsupported': 'Le besoin de cette sous-préparation doit être précisé.',
  'unconfirmed-quantity': 'Quantité ou unité à confirmer.',
  'unconfirmed-loss': 'Pertes à confirmer.',
  'missing-store-link': 'Article du magasin à confirmer.',
  'ambiguous-store-link': 'L’article du magasin doit être confirmé.',
  'unit-conversion-unsupported': 'L’unité du magasin est incompatible.',
  'quantity-outside-draft': 'La quantité dépasse la capacité d’une ligne.',
  'draft-capacity': 'La préparation peut contenir jusqu’à 40 articles.'
}

export function storeQuantity(value: number, unit: PegolottiStoreUnit): string {
  const label = unit === 'piece' && value > 1 ? 'pièces' : restaurantUnitLabels[unit]
  return `${formatPegolottiStockQuantity(value)} ${label}`
}

export function PegolottiRecipeIssues({
  issues,
  detail
}: {
  issues: PegolottiRecipePreparationIssue[]
  detail: Extract<PegolottiRecipeArchiveDetail, { status: 'historical' }>
}) {
  const t = useTranslate()
  return (
    <ul
      className="space-y-1 text-muted-foreground"
      aria-label={t('pegolotti.baskets.458d7a237a43', 'Requirements to clarify')}
    >
      {issues.map(({ ingredientId, reason }) => {
        const name = detail.ingredients.find(({ id }) => id === ingredientId)?.referenceName
        return (
          <li key={`${ingredientId}:${reason}`}>
            {name && `${name} · `}
            {issueMessages[reason]}
          </li>
        )
      })}
    </ul>
  )
}

export function CostEstimate({
  cost,
  detail
}: {
  cost: PegolottiRecipeCost
  detail: Extract<PegolottiRecipeArchiveDetail, { status: 'historical' }>
}) {
  const t = useTranslate()
  if (cost.status === 'blocked') {
    return <PegolottiRecipeIssues issues={cost.issues} detail={detail} />
  }
  if (cost.status === 'unavailable') {
    return (
      <p role="alert">
        {t('pegolotti.baskets.ec12594a77f8', 'The cost is unavailable. Review the sheet.')}
      </p>
    )
  }
  const { amountHtCents, portionHtCents, missingProducts } = cost
  return (
    <div className="space-y-1" role="status">
      {amountHtCents !== null && portionHtCents !== null ? (
        <p className="font-medium tabular-nums">
          {formatPegolottiAmount(amountHtCents)}{' '}
          {t('pegolotti.baskets.9943bcdbc762', 'Excl. tax ·')}{' '}
          {formatPegolottiAmount(portionHtCents)}{' '}
          {t('pegolotti.baskets.37c38e9b4930', 'Excl. tax per portion')}
        </p>
      ) : (
        <p>{t('pegolotti.baskets.cca8927cc92c', 'The total cost still needs confirmation.')}</p>
      )}
      <p className="text-muted-foreground">
        {t('pegolotti.baskets.c2795e32c8d6', 'Estimate based on purchases in the last 90 days.')}
      </p>
      {missingProducts.length > 0 && (
        <p className="text-muted-foreground">
          {t(
            'pegolotti.baskets.a1b89a2275f9',
            'Prices excluding tax or purchase quantities to confirm for'
          )}{' '}
          {missingProducts.join(', ')}.
        </p>
      )}
    </div>
  )
}
