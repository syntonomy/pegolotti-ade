import { defineFixture } from '../../component-fixtures/component-fixture'
import { PegolottiSupplierCard } from './PegolottiSupplierCard'

export const completedConnector = defineFixture({
  width: 900,
  render: () => (
    <div className="p-4">
      <PegolottiSupplierCard
        supplier={{
          id: 'connector-0123456789abcdef',
          name: 'Fournisseur de démonstration',
          description: 'Catalogue et connecteur prêts à utiliser.',
          status: 'done',
          connectionStatus: 'connected',
          monitoring: false,
          lastSyncedAt: '2026-12-08T14:00:00Z',
          nextRunAt: null,
          error: null
        }}
        metroBackfill={null}
        pending={undefined}
        onConnect={() => undefined}
        onCheckConnection={() => undefined}
        onSync={() => undefined}
        onOpenConnectorConversation={() => undefined}
      />
    </div>
  )
})
