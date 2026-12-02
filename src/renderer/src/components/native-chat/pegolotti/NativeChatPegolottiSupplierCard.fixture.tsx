import { defineFixture } from '../../../component-fixtures/component-fixture'
import { createOrcaSessionId } from '../../../../../shared/agent-session/identity/orca-session-address'
import type {
  PegolottiInvoiceDelegationChatResult,
  PegolottiSupplierChatResult
} from '../../../../../shared/pegolotti-supplier-chat'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { NATIVE_CHAT_APPEARANCE_ROOT_CLASS } from '../appearance/native-chat-appearance-style'
import { NativeChatVisualOwnerContext } from '../media/visuals/native-chat-visual-owner'
import { NativeChatPegolottiSupplierCard } from './NativeChatPegolottiSupplierCard'

const observedAt = '2026-09-14T09:30:00+02:00'

const results = [
  {
    kind: 'prices',
    total: 2,
    prices: [
      {
        supplierId: 'bullays',
        reference: 'EX-HUILE',
        name: 'Huile de colza 10 L',
        unit: 'Bidon de 10 L',
        amountCents: 1990,
        previousAmountCents: 2055,
        taxBasis: 'HT',
        currency: 'EUR',
        observedAt
      },
      {
        supplierId: 'bullays',
        reference: 'EX-SAUCE',
        name: 'Sauce poivre 1 L',
        unit: 'Bouteille de 1 L',
        amountCents: 539,
        previousAmountCents: 499,
        taxBasis: 'HT',
        currency: 'EUR',
        observedAt
      }
    ]
  },
  {
    kind: 'invoices',
    total: 1,
    invoices: [
      {
        id: 'example-pdf',
        number: 'EX-2026-001',
        issuedOn: '2026-09-14',
        totalCents: 26256,
        currency: 'EUR',
        analysisStatus: 'complete'
      }
    ]
  },
  {
    kind: 'connection',
    supplierName: 'Bullay’s',
    connectionStatus: 'connected',
    lastSyncedAt: observedAt
  },
  {
    kind: 'cart-change',
    supplierId: 'bullays',
    intentId: '56f90984-7136-4420-b2c4-5866fb3512eb',
    label: 'Ajouter au panier · Barquettes riz crousty × 2'
  }
] satisfies PegolottiSupplierChatResult[]

function installWidgetFixture(): void {
  document.documentElement.classList.add('pegolotti-shell')
  window.api.pegolotti = {
    ...window.api.pegolotti,
    supplierAutomation: async () => ({
      supplier: {
        id: 'bullays',
        name: 'Bullay’s',
        description: '',
        lastSyncedAt: observedAt,
        nextRunAt: null,
        monitoring: true,
        status: 'done',
        connectionStatus: 'connected',
        error: null
      },
      runs: []
    }),
    onSupplierChange: () => () => {},
    openInvoice: async () => {},
    confirmCartChange: async () => ({ supplierId: 'bullays', lines: [], totalCents: null })
  } as NonNullable<Window['api']['pegolotti']>
}

function Widgets({ items }: { items: PegolottiSupplierChatResult[] }): React.JSX.Element {
  return (
    <div data-pegolotti-assistant-workspace="">
      <div className={`${NATIVE_CHAT_APPEARANCE_ROOT_CLASS} grid gap-3 p-2`}>
        <NativeChatVisualOwnerContext
          value={{
            target: { kind: 'local' },
            worktreeId: 'fixture',
            sessionId: 'fixture',
            tabId: 'fixture'
          }}
        >
          {items.map((result) => (
            <NativeChatPegolottiSupplierCard key={result.kind} result={result} />
          ))}
        </NativeChatVisualOwnerContext>
      </div>
    </div>
  )
}

export const resultsDesktop = defineFixture({
  width: 740,
  setup: installWidgetFixture,
  render: () => <Widgets items={results} />
})

export const resultsCompact = defineFixture({
  width: 400,
  setup: installWidgetFixture,
  render: () => <Widgets items={results.slice(0, 2)} />
})

export const actionsCompact = defineFixture({
  width: 400,
  setup: installWidgetFixture,
  render: () => <Widgets items={results.slice(2)} />
})

const invoiceDelegation: PegolottiInvoiceDelegationChatResult = {
  kind: 'invoice-delegation',
  supplierId: 'metro',
  runId: 'run_345abc981234',
  taskId: 'task_1234567890ab',
  taskStatus: 'dispatched',
  dispatchId: 'ctx_a1cdef123456',
  dispatchStatus: 'dispatched',
  recipientSessionId: createOrcaSessionId(() => '01d5452f-b2e8-4c40-bdb8-919695c3301a')
}

export const delegationSimple = defineFixture({
  width: 420,
  setup: installWidgetFixture,
  render: () => <Widgets items={[invoiceDelegation]} />
})

export const delegationExpert = defineFixture({
  width: 560,
  setup: installWidgetFixture,
  store: { settings: { ...getDefaultSettings('/fixture'), pegolottiExpertMode: true } },
  render: () => <Widgets items={[invoiceDelegation]} />,
  interact: (frame) => frame.querySelector('summary')?.click()
})
