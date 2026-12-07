export function PegolottiQuantityRules({
  minQuantity,
  quantityStep
}: {
  minQuantity?: number | null
  quantityStep?: number | null
}): React.JSX.Element | null {
  const rules = [
    minQuantity != null && minQuantity !== 1 && `Minimum ${minQuantity.toLocaleString('fr-FR')}`,
    quantityStep != null && quantityStep !== 1 && `Pas de ${quantityStep.toLocaleString('fr-FR')}`
  ]
    .filter(Boolean)
    .join(' · ')
  return rules ? <p className="text-xs text-muted-foreground">{rules}</p> : null
}
