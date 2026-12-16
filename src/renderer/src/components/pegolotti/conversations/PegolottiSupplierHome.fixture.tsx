import { defineFixture } from '../../../component-fixtures/component-fixture'
import type { PegolottiCatalogueProduct } from '../../../../../shared/pegolotti-catalogue'
import { PegolottiSupplierHomeView } from './PegolottiSupplierHomeView'

const supplierId = 'fixture-supplier'
const product = (id: string, name: string, amountCents: number): PegolottiCatalogueProduct => ({
  supplierId,
  id,
  name,
  observedAt: '2026-12-16T08:00:00.000Z',
  amountCents,
  taxBasis: 'HT'
})

export const home = defineFixture({
  width: 560,
  setup: () => document.documentElement.classList.add('pegolotti-shell'),
  render: () => (
    <div className="bg-background p-5 text-foreground">
      <PegolottiSupplierHomeView
        cart={{
          state: 'read',
          cart: {
            supplierId,
            lines: [
              {
                id: '1',
                productId: 'a',
                name: 'Huile de tournesol',
                quantity: 2,
                format: 'Bidon 5 L',
                amountCents: 2380
              },
              {
                id: '2',
                productId: 'b',
                name: 'Farine T55',
                quantity: 4,
                format: 'Sac 10 kg',
                amountCents: 3560
              }
            ],
            totalCents: 5940,
            totalTaxBasis: 'HT'
          }
        }}
        products={[
          product('a', 'Huile de tournesol', 1190),
          product('b', 'Farine T55', 890),
          product('c', 'Sucre semoule', 1245),
          product('d', 'Tomates pelées entières au jus', 430)
        ]}
        catalogueTotal={1284}
        orders={[
          { id: 'o1', supplierId, reference: '48213', orderedOn: '2026-12-09', totalCents: 21840 },
          { id: 'o2', supplierId, reference: '47990', orderedOn: '2026-12-02', totalCents: 18410 }
        ]}
        orderCount={12}
        readImage={async () => null}
        onOpenCatalogue={() => {}}
        onOpenOrders={() => {}}
      />
    </div>
  )
})
