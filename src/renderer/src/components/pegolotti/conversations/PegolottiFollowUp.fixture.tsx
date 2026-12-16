import { defineFixture } from '../../../component-fixtures/component-fixture'
import type { PegolottiConversation } from '../../../../../shared/pegolotti-conversations'
import { PegolottiFollowUpView } from './PegolottiFollowUpView'

const now = new Date('2026-12-16T11:00:00').getTime()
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
  lastActiveAt: now,
  unread: false,
  ...fields
})

export const followUp = defineFixture({
  width: 440,
  setup: () => document.documentElement.classList.add('pegolotti-shell'),
  render: () => (
    <div className="flex h-[640px] flex-col bg-background text-foreground">
      <PegolottiFollowUpView
        now={now}
        onOpen={() => {}}
        conversations={[
          row('promocash', 'Promocash', { live: 'replying' }),
          row('pomona', 'Pomona', { live: 'needs-you' }),
          row('metro', 'METRO', {
            unread: true,
            lastActiveAt: new Date('2026-12-16T09:48:00').getTime(),
            preview: 'Facture reçue : 46,27 € HT, à rapprocher de la commande du 12/12.'
          }),
          row('transgourmet', 'Transgourmet', {
            lastActiveAt: new Date('2026-12-16T08:05:00').getTime(),
            preview: 'Catalogue lu : 3 prix ont changé.'
          }),
          row('veille', 'Agent Veille', {
            kind: 'watch',
            lastActiveAt: new Date('2026-12-15T18:20:00').getTime(),
            preview: '4 offres trouvées pour l’huile d’olive.'
          }),
          row('primeurs', 'Primeurs Lefèvre', {
            lastActiveAt: new Date('2026-12-11T08:00:00').getTime(),
            preview: 'Commande confirmée.'
          })
        ]}
      />
    </div>
  )
})
