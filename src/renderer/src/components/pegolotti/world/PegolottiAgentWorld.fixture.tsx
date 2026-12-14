import { Box } from 'lucide-react'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { BotSchema } from '../../../../../shared/bot-types'
import {
  PEGOLOTTI_CONNECTORS_TEMPLATE,
  PEGOLOTTI_INVOICES_TEMPLATE,
  PEGOLOTTI_PRODUCTS_TEMPLATE
} from '../../../../../shared/bots/bot-template-catalog/pegolotti'
import type { PegolottiInvoiceAnalysisUpdate } from '../../../../../shared/pegolotti-invoice-analysis-activity'
import { PegolottiPage, PegolottiPageContent, PegolottiPageHeader } from '../PegolottiPageHeader'
import PegolottiAgentWorld from './PegolottiAgentWorld'

const profile = 'fixture-world'
const time = '2026-11-19T14:22:00Z'
const bots = [
  {
    id: 'factures',
    name: 'Agent Factures',
    pegolottiManagedRole: 'invoices',
    templateId: PEGOLOTTI_INVOICES_TEMPLATE,
    avatarColor: '#e9b613'
  },
  {
    id: 'achats',
    name: 'Agent Achats',
    pegolottiManagedRole: 'purchasing',
    avatarColor: '#6faaff'
  },
  {
    id: 'fournisseurs',
    name: 'Agent Fournisseurs',
    pegolottiManagedRole: 'suppliers',
    avatarColor: '#43a68e'
  },
  {
    id: 'veille',
    name: 'Agent Veille',
    pegolottiManagedRole: 'price-watch',
    avatarColor: '#c68561'
  },
  {
    id: 'produits',
    name: 'Agent Produits',
    templateId: PEGOLOTTI_PRODUCTS_TEMPLATE,
    avatarColor: '#9976d1'
  },
  {
    id: 'connecteurs',
    name: 'Agent Connecteurs',
    templateId: PEGOLOTTI_CONNECTORS_TEMPLATE,
    avatarColor: '#c68561'
  }
].map((bot) =>
  BotSchema.parse({
    hostId: 'local',
    folder: bot.id,
    folderWorkspaceId: `fixture-${bot.id}`,
    agent: 'codex',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    createdAt: Date.parse(time),
    updatedAt: Date.parse(time),
    ...bot
  })
)

const invoice: PegolottiInvoiceAnalysisUpdate = {
  profileId: profile,
  activity: {
    batchId: 'fixture-invoice-batch',
    supplierId: 'grossiste-beta',
    startedAt: time,
    completed: 3,
    total: 8,
    currentDocument: { invoiceId: 'fixture-invoice', title: 'Facture de démonstration 2026-004' }
  }
}

function setup(): void {
  document.documentElement.classList.add('pegolotti-shell')
  window.api.runtime.call = async ({ method }) => ({
    id: 'fixture-call',
    ok: true,
    result: method === 'bots.chats.own' ? { chats: {} } : { bots },
    _meta: { runtimeId: profile }
  })
  window.api.runtime.subscribe = async (_args, onResponse) => {
    onResponse({
      id: 'fixture-status',
      ok: true,
      result: { type: 'snapshot', sessions: [] },
      _meta: { runtimeId: profile }
    })
    return { unsubscribe: () => undefined, sendBinary: () => undefined }
  }
  const activities = {
    supplierDirectory: async () => [{ id: 'grossiste-beta', name: 'Grossiste Beta' }],
    invoiceAnalysisActivity: async () => invoice,
    onInvoiceAnalysisActivity: () => () => undefined,
    invoiceDelegationActivity: async () => ({ profileId: profile, activity: null }),
    onInvoiceDelegationRecorded: () => () => undefined,
    supplierCollectionActivity: async () => ({
      profileId: profile,
      activity: [
        {
          key: 'fixture-promotions',
          supplierId: 'grossiste-beta',
          supplierName: 'Grossiste Beta',
          kind: 'promotions',
          phase: 'running'
        }
      ]
    }),
    onSupplierChange: () => () => undefined,
    orchestratedWork: async () => ({ profileId: profile, activity: null }),
    onLogsChange: () => () => undefined,
    portalPreview: async () => null
  } satisfies Partial<NonNullable<Window['api']['pegolotti']>>
  window.api.pegolotti = { ...window.api.pegolotti, ...activities } as NonNullable<
    Window['api']['pegolotti']
  >
}

function renderWorld(focus?: { botId: string; hostId: 'local' }): React.JSX.Element {
  return (
    <PegolottiPage>
      <PegolottiPageHeader title="Activité 3D" icon={Box}>
        <span className="text-xs text-muted-foreground">Données de démonstration</span>
      </PegolottiPageHeader>
      <PegolottiPageContent>
        <PegolottiAgentWorld focus={focus} />
      </PegolottiPageContent>
    </PegolottiPage>
  )
}

async function waitFor(frame: HTMLElement, selector: string): Promise<HTMLElement> {
  const end = performance.now() + 25_000
  while (performance.now() < end) {
    const match = frame.querySelector<HTMLElement>(selector)
    if (match) {
      return match
    }
    if (frame.querySelector('[data-pegolotti-world="unavailable"]')) {
      throw new Error('Le contexte WebGL de la recette est indisponible.')
    }
    await new Promise((resolve) => setTimeout(resolve, 80))
  }
  throw new Error(`Élément de recette indisponible : ${selector}`)
}

export const equipe = defineFixture({
  width: 1152,
  store: { activeOrcaProfileId: profile },
  setup,
  render: () => renderWorld(),
  async interact(frame) {
    await waitFor(frame, '[data-pegolotti-world="ready"]')
  }
})

export const factures = defineFixture({
  width: 1152,
  store: { activeOrcaProfileId: profile },
  setup,
  render: () => renderWorld({ botId: 'factures', hostId: 'local' }),
  async interact(frame) {
    await waitFor(frame, '[data-pegolotti-world="ready"]')
    await waitFor(frame, '[role="progressbar"]')
  }
})
