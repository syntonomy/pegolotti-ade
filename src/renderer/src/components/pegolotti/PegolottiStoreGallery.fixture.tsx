import { defineFixture } from '../../component-fixtures/component-fixture'
import type { PegolottiStoreProduct } from '../../../../shared/pegolotti-restaurant-store'
import { PegolottiStoreGallery } from './PegolottiStoreGallery'

const supplierId = 'fixture-supplier'
const article = (
  id: string,
  name: string,
  unit: PegolottiStoreProduct['unit'],
  amountCents?: number
): PegolottiStoreProduct => ({
  id,
  name,
  unit,
  createdAt: '2026-12-01T08:00:00.000Z',
  ...(amountCents && {
    mainOffer: {
      supplierId,
      id: `offer-${id}`,
      name,
      observedAt: '2026-12-16T08:00:00.000Z',
      amountCents,
      taxBasis: 'HT'
    }
  })
})

export const gallery = defineFixture({
  width: 720,
  setup: () => document.documentElement.classList.add('pegolotti-shell'),
  render: () => (
    <div className="bg-background text-foreground">
      <PegolottiStoreGallery
        products={[
          article('1', 'Beurre doux AOP', 'kg', 950),
          article('2', 'Burrata', 'piece', 240),
          article('3', 'Café en grains', 'kg', 1590),
          article('4', 'Citrons jaunes', 'kg'),
          article('5', 'Crème liquide 35 %', 'l', 412)
        ]}
        source={{
          supplierNames: new Map([[supplierId, 'METRO']]),
          readImage: async () => null
        }}
        onSelect={() => {}}
        onOpenNeed={() => {}}
        quantity={undefined}
      />
    </div>
  )
})
