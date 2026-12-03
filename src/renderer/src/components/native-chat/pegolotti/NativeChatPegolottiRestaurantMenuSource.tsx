import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { openPegolottiConversation } from '@/lib/agent-session/open/open-pegolotti-conversation'
import { useAppStore } from '@/store'
import type {
  PegolottiRestaurantMenuImportStart,
  PegolottiRestaurantMenuSourceCard
} from '../../../../../shared/pegolotti-restaurant-menu'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'
import { NativeChatPegolottiRestaurantMenuCard } from './NativeChatPegolottiRestaurantMenuCard'
import { useTranslate } from '@/i18n/use-translate'

const reasons = {
  'access-restricted': 'La plateforme limite l’accès à cette carte.',
  unreachable: 'La page du restaurant ne répond pas.',
  unreadable: 'La carte n’a pas été trouvée dans la page chargée.',
  'delivery-context-required': 'Renseigne une adresse de livraison sur le portail.'
} satisfies Record<PegolottiRestaurantMenuSourceCard['reason'], string>

export function NativeChatPegolottiRestaurantMenuSource({
  result
}: {
  result: PegolottiRestaurantMenuSourceCard
}): React.JSX.Element | null {
  const t = useTranslate()
  const { profileId, reason, url } = result
  const current = useAppStore(
    (state) => state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
  )
  const owner = useNativeChatVisualOwner()
  const [busy, setBusy] = useState<'open' | 'read'>()
  const [opened, setOpened] = useState(false)
  const [error, setError] = useState(false)
  const [setupRequired, setSetupRequired] = useState(reason === 'delivery-context-required')
  const [imported, setImported] =
    useState<Extract<PegolottiRestaurantMenuImportStart, { status: 'imported' }>>()
  const api = window.api?.pegolotti?.restaurantMenu
  if (!api || !current || owner?.target.kind !== 'local') {
    return null
  }
  if (imported) {
    const { menu, kept } = imported
    return (
      <NativeChatPegolottiRestaurantMenuCard
        result={{
          kind: 'restaurant-menu-import',
          profileId,
          url: menu.url,
          previewId: menu.id,
          restaurantName: menu.restaurantName,
          coverage: menu.coverage,
          itemCount: new Set(menu.categories.flatMap(({ items }) => items.map(({ id }) => id)))
            .size,
          saved: true,
          kept
        }}
      />
    )
  }
  const open = async () => {
    setBusy('open')
    setError(false)
    await finishPegolottiAction(
      async () => {
        try {
          await api.openSource({ profileId, url })
          setOpened(true)
        } catch {
          setError(true)
        }
      },
      () => {
        setBusy(undefined)
      }
    )
  }
  const read = async () => {
    setBusy('read')
    setError(false)
    await finishPegolottiAction(
      async () => {
        try {
          const attempt = await api.startImport({ profileId, url })
          if (attempt.status === 'imported') {
            setImported(attempt)
          } else if (attempt.status === 'setup-required') {
            setSetupRequired(true)
          } else if (attempt.status === 'invalid-link' || attempt.status === 'unavailable') {
            setError(true)
          } else if (attempt.bot.chatSessionId && attempt.bot.chatSessionId !== owner.sessionId) {
            await openPegolottiConversation({
              profileId,
              sessionId: attempt.bot.chatSessionId,
              target: owner.target,
              displayName: attempt.bot.name,
              surface: 'recipes'
            })
          }
        } catch {
          setError(true)
        }
      },
      () => {
        setBusy(undefined)
      }
    )
  }
  return (
    <Card className="gap-0 py-0 shadow-none">
      <CardContent className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">
            {reasons[setupRequired ? 'delivery-context-required' : reason]}
          </p>
          {opened && (
            <p className="text-xs text-muted-foreground">
              {setupRequired
                ? t(
                    'pegolotti.menu.93d18774d8a9',
                    'Once the address is entered, restart the import.'
                  )
                : t('pegolotti.menu.e95474d5e737', 'Once the menu is visible, restart the import.')}
            </p>
          )}
          {error && (
            <p role="alert" className="mt-1 text-xs text-destructive">
              {t('pegolotti.menu.82f81d650110', 'Could not resume reading right now.')}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="xs" variant="outline" disabled={Boolean(busy)} onClick={() => void open()}>
            {busy === 'open'
              ? t('pegolotti.menu.169f163ecb0b', 'Opening…')
              : t('pegolotti.menu.020f65bea28b', 'Open portal')}
          </Button>
          {opened && (
            <Button size="xs" disabled={Boolean(busy)} onClick={() => void read()}>
              {busy === 'read'
                ? t('pegolotti.menu.6f659ea4e571', 'Importing…')
                : t('pegolotti.menu.e7924c7b5e30', 'Restart import')}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
