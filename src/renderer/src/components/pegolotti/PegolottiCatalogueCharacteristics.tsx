import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiCatalogueProduct as Product } from '../../../../shared/pegolotti-catalogue'
import {
  PEGOLOTTI_ATTRIBUTE_LABELS,
  readPegolottiCatalogueAttributes
} from '../../../../shared/pegolotti-product-attributes'
import {
  PEGOLOTTI_MEASUREMENT_LABELS,
  type PegolottiProductMeasurement
} from '../../../../shared/pegolotti-product-measurements'

export function PegolottiCatalogueCharacteristics({
  product
}: {
  product: Product
}): React.JSX.Element {
  const t = useTranslate()
  const evidence = readPegolottiCatalogueAttributes(product)
  const properties: {
    name: string
    value: string | number | null | undefined
    sources?: PegolottiProductMeasurement['sources']
  }[] = [
    { name: 'Référence', value: product.reference },
    { name: 'Marque', value: product.brand },
    { name: 'Catégorie', value: product.category },
    { name: 'Variante', value: product.variant },
    { name: t('pegolotti.products.format', 'Format'), value: product.format },
    { name: 'Conditionnement', value: product.packaging },
    { name: 'Unité', value: product.unit },
    { name: 'Quantité minimale', value: product.minQuantity },
    { name: 'Pas de quantité', value: product.quantityStep },
    ...(product.measurements ?? []).map(({ key, unit, value, status, sources }) => ({
      name: PEGOLOTTI_MEASUREMENT_LABELS[key],
      value:
        status === 'conflict'
          ? t('pegolotti.products.3bb1cace4c95', 'Conflicting values')
          : value !== null
            ? `${value.toLocaleString('fr-FR')} ${unit}`
            : 'Unité ou valeur à vérifier',
      sources: status === 'observed' ? [] : sources
    }))
  ].filter(({ value }) => value != null && value !== '')
  for (const attribute of product.attributes ?? []) {
    if (
      attribute.value !== '' &&
      !properties.some(
        ({ name, value }) => name === attribute.name && String(value) === attribute.value
      )
    ) {
      properties.push(attribute)
    }
  }

  return (
    <div className="space-y-4">
      {product.description && (
        <p className="wrap-anywhere whitespace-pre-line">{product.description}</p>
      )}
      {properties.length > 0 && (
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          {properties.map((property, index) => {
            const { name, value } = property
            return (
              <div key={`${name}-${index}`} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{name}</dt>
                <dd className="wrap-anywhere font-medium">{value}</dd>
                {property.sources?.length ? (
                  <dd className="wrap-anywhere text-xs text-muted-foreground">
                    {property.sources
                      .map((source) => `${source.name} · ${source.value}`)
                      .join(' / ')}
                  </dd>
                ) : null}
              </div>
            )
          })}
        </dl>
      )}
      {evidence.length > 0 && (
        <section className="space-y-2 border-t border-border pt-3">
          <h3 className="font-medium">
            {t('pegolotti.products.f5ee3f89e837', 'Comparable specifications')}
          </h3>
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {evidence.map(({ key, status, value, sources }) => (
              <div key={key} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{PEGOLOTTI_ATTRIBUTE_LABELS[key]}</dt>
                <dd className="wrap-anywhere">
                  {value ??
                    (status === 'conflict'
                      ? t('pegolotti.products.3bb1cace4c95', 'Conflicting values')
                      : t('pegolotti.products.38232e9ff56e', 'To specify'))}
                  {status !== 'observed' && (
                    <span className="block text-xs text-muted-foreground">
                      {sources.map((source) => `${source.name} · ${source.value}`).join(' / ')}
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {!product.description && !properties.length && !evidence.length && (
        <p className="text-muted-foreground">
          {t('pegolotti.products.d89401a4cc24', 'No specifications provided.')}
        </p>
      )}
    </div>
  )
}
