import { defineFixture } from '../../component-fixtures/component-fixture'
import { PegolottiConnectorReview } from './PegolottiConnectorReview'

export const feedback = defineFixture({
  width: 720,
  store: { activeOrcaProfileId: 'fixture-profile' },
  render: () => (
    <PegolottiConnectorReview
      supplierId="connector-0123456789abcdef"
      supplierName="Fournisseur de démonstration"
      request={async () => ({ agent: 'not-configured' })}
    />
  ),
  interact: async (frame) => {
    frame.querySelector<HTMLButtonElement>('button')?.click()
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
})
