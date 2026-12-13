import type { ComponentProps } from 'react'
import type { PegolottiCatalogueProduct } from '../../../../shared/pegolotti-catalogue'
import { PegolottiAgentButton } from './PegolottiAgentButton'

export function PegolottiCatalogueProductAssistant({
  product,
  supplierName,
  prepare,
  onOpened
}: {
  product: PegolottiCatalogueProduct
  supplierName: string
  prepare: ComponentProps<typeof PegolottiAgentButton>['prepare']
  onOpened: () => void
}) {
  return (
    <PegolottiAgentButton
      name="Demander sur ce produit"
      iconOnly
      prepare={prepare}
      onOpened={onOpened}
      draft={{
        text: `Quel est le prix de « ${[product.name, product.variant, product.format, product.packaging].filter(Boolean).join(' · ')} » chez ${supplierName} ? Est-ce disponible ?`,
        context: `Consulte la fiche exacte avec rechercher_catalogue_fournisseur et ${JSON.stringify({ fournisseur: product.supplierId, produit: product.id })}. Présente les tarifs par mode documentés, la disponibilité, le colisage et les informations à vérifier, avec la date de la source.`
      }}
    />
  )
}
