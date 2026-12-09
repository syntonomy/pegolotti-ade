import { defineFixture } from '../../component-fixtures/component-fixture'
import type { PegolottiCatalogueProduct } from '../../../../shared/pegolotti-catalogue'
import { PegolottiCatalogueProduct as ProductRow } from './PegolottiCatalogueProduct'
import { PegolottiCatalogueProductDialog } from './PegolottiCatalogueProductDialog'
import { PegolottiSupplierCart } from './PegolottiSupplierCart'
import { PegolottiCatalogueQualityNotice } from './PegolottiCatalogueQualityIssues'

const product: PegolottiCatalogueProduct = {
  supplierId: 'fixture-supplier',
  id: 'mozzarella',
  reference: 'M-12',
  name: 'Mozzarella fraîche',
  observedAt: '2026-12-08T10:00:00Z',
  format: '12 kg',
  packaging: '5 sachets de 2 kg/colis',
  amountCents: 5499,
  taxBasis: 'HT',
  priceBasis: 'pack',
  vatRate: 5.5,
  fulfillment: 'delivery',
  prices: [
    {
      fulfillment: 'delivery',
      amountCents: 5499,
      taxBasis: 'HT',
      priceBasis: 'pack',
      vatRate: 5.5,
      sourceLabel: 'Prix en livraison'
    },
    {
      fulfillment: 'pickup',
      amountCents: 5299,
      taxBasis: 'HT',
      priceBasis: 'pack',
      vatRate: 5.5,
      sourceLabel: 'Prix sur place'
    }
  ],
  attributes: [
    { name: 'Format', value: '12 kg' },
    { name: 'Conditionnement', value: '5 sachets de 2 kg/colis' },
    { name: 'Format', value: '10 kg' },
    { name: 'Prix unitaire', value: '4.16€ HT/ kilo' },
    { name: 'Conservation', value: 'Produit frais' }
  ],
  measurements: [
    {
      key: 'netWeight',
      unit: 'g',
      value: null,
      status: 'conflict',
      sources: [
        { name: 'Format', value: '12 kg' },
        { name: 'Conditionnement', value: '5 sachets de 2 kg/colis' }
      ]
    }
  ],
  qualityIssues: [
    {
      code: 'pack-quantity-conflict',
      sources: [
        { name: 'Format', value: '12 kg' },
        { name: 'Conditionnement', value: '5 sachets de 2 kg/colis' }
      ],
      calculation: '5 × 2 kg = 10 kg ; format publié : 12 kg.'
    }
  ],
  availability: 'available'
}

export const catalogueAndCart = defineFixture({
  width: 1100,
  render: () => (
    <div className="grid items-start gap-4 p-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="lg:col-span-2">
        <PegolottiCatalogueQualityNotice count={1} onView={() => undefined} />
      </div>
      <ul className="rounded-xl border border-border bg-card">
        <ProductRow
          product={product}
          gallery={false}
          showPromotion={false}
          readImage={async () => null}
          canAdd
          disabled={false}
          quantity={0}
          onSetQuantity={() => undefined}
          onOpen={() => undefined}
        />
      </ul>
      <PegolottiSupplierCart
        supplierName="Fournisseur de démonstration"
        cart={{
          supplierId: product.supplierId,
          fulfillment: 'delivery',
          lines: [
            {
              id: product.id,
              productId: product.id,
              name: product.name,
              quantity: 1,
              amountCents: 5499,
              format: product.format,
              packaging: product.packaging
            }
          ],
          totalCents: 5499,
          totalTaxBasis: 'HT'
        }}
        pending={false}
        checkingOut={false}
        error={null}
        onRefresh={() => undefined}
        onChange={() => undefined}
        checkoutAvailable
        openCheckout={async () => 'cart'}
      />
    </div>
  )
})

export const productSheet = defineFixture({
  width: 960,
  render: () => (
    <PegolottiCatalogueProductDialog
      product={product}
      supplierName="Fournisseur de démonstration"
      showPromotion={false}
      readImage={async () => null}
      canAdd
      disabled={false}
      quantity={0}
      onSetQuantity={() => undefined}
      onOfferVerified={() => undefined}
      onClose={() => undefined}
    />
  )
})

export const publishedMeasure = defineFixture({
  width: 900,
  render: () => (
    <ul className="rounded-xl border border-border bg-card">
      <ProductRow
        product={{
          ...product,
          name: 'Dessert de démonstration',
          format: null,
          packaging: null,
          attributes: [{ name: 'Poids publié', value: '130g' }],
          measurements: [],
          qualityIssues: []
        }}
        gallery={false}
        showPromotion={false}
        readImage={async () => null}
        canAdd
        disabled={false}
        quantity={0}
        onSetQuantity={() => undefined}
        onOpen={() => undefined}
      />
    </ul>
  )
})
