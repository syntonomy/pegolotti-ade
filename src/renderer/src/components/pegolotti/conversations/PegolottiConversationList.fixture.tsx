import { defineFixture } from '../../../component-fixtures/component-fixture'
import type { PegolottiConversation } from '../../../../../shared/pegolotti-conversations'
import { PegolottiConversationListView } from './PegolottiConversationListView'
import { PegolottiDestinationRail } from './PegolottiDestinationRail'

const at = (hour: number, minute: number): number => new Date().setHours(hour, minute, 0, 0)
const row = (
  botId: string,
  title: string,
  fields: Partial<PegolottiConversation>
): PegolottiConversation => ({
  botId,
  chatId: botId,
  kind: 'supplier',
  title,
  pinned: false,
  live: 'idle',
  lastActiveAt: at(9, 0),
  unread: false,
  ...fields
})

const conversations = [
  row('pegolotti', 'Assistant Pegolotti', {
    kind: 'pegolotti',
    pinned: true,
    lastActiveAt: at(10, 42),
    preview: 'Votre préparation de commande compte 5 articles.'
  }),
  row('pomona', 'Pomona', { live: 'needs-you', lastActiveAt: at(10, 15), unread: true }),
  row('metro', 'METRO', {
    lastActiveAt: at(9, 48),
    unread: true,
    preview: 'Facture reçue : 46,27 € HT, à rapprocher de la commande du 12/12.'
  }),
  row('promocash', 'Promocash', { live: 'replying', lastActiveAt: at(9, 30) }),
  row('primeurs', 'Primeurs Lefèvre et Fils — Marché d’Intérêt National de Rungis', {
    lastActiveAt: new Date('2026-12-12T08:00:00').getTime(),
    preview: 'Catalogue lu.'
  }),
  row('recherche', 'Huile d’olive vierge extra', {
    kind: 'watch',
    productId: 'huile',
    lastActiveAt: 0,
    unread: true,
    preview: '4 offres, 2 non lues'
  }),
  row('veille', 'Agent Veille', {
    kind: 'watch',
    lastActiveAt: new Date('2026-12-11T08:00:00').getTime()
  })
]

export const list = defineFixture({
  width: 480,
  // The Pegolotti tokens live on the shell class the desktop sets at startup.
  setup: () => document.documentElement.classList.add('pegolotti-shell'),
  render: () => (
    <div className="flex h-[620px] bg-background text-foreground">
      <PegolottiDestinationRail
        current="suppliers"
        showStore
        unread={{ pegolotti: 1, suppliers: 3 }}
        onOpen={() => {}}
      />
      <PegolottiConversationListView
        title="Fournisseurs"
        createLabel="Ajouter un fournisseur"
        conversations={conversations}
        activeBotId="metro"
        onOpen={() => {}}
        onCreate={() => {}}
      />
    </div>
  )
})
