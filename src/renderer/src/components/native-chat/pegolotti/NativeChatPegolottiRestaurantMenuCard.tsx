import { useState } from 'react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useAppStore } from '@/store'
import type { PegolottiRestaurantMenuImportCard } from '../../../../../shared/pegolotti-restaurant-menu'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'
import { useTranslate } from '@/i18n/use-translate'

export function NativeChatPegolottiRestaurantMenuCard({
  result
}: {
  result: PegolottiRestaurantMenuImportCard
}): React.JSX.Element | null {
  const t = useTranslate()
  const { profileId, previewId, itemCount, coverage, kept } = result
  const current = useAppStore(
    (state) => state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
  )
  const owner = useNativeChatVisualOwner()
  const [status, setStatus] = useState<'saving' | 'saved' | 'error'>()
  const api = window.api?.pegolotti?.restaurantMenu
  if (!api || !current || owner?.target.kind !== 'local') {
    return null
  }
  const saved = result.saved === true || status === 'saved'
  const dishes = itemCount === 1 ? '1 plat' : `${itemCount} plats`
  const action = saved ? 'importé' : 'relevé'
  const open = () => requestPegolottiNavigation({ destination: 'recipes' })
  const confirm = async () => {
    setStatus('saving')
    try {
      await api.save({ profileId, previewId })
      setStatus('saved')
      const state = useAppStore.getState()
      if (!state.orcaProfileSwitching && state.activeOrcaProfileId === profileId) {
        open()
      }
    } catch {
      setStatus('error')
    }
  }
  return (
    <Card className="gap-0 py-0 shadow-none">
      <CardContent className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <p className="text-sm font-medium wrap-anywhere">{result.restaurantName}</p>
          <p className="text-xs text-muted-foreground">
            {kept
              ? t('pegolotti.menu.a25d0565ead8', 'Existing menu preserved')
              : `${dishes} ${action}${itemCount === 1 ? '' : 's'}`}
            {!kept && coverage === 'partial' && t('pegolotti.menu.7115c6fd3c78', ' · Partial menu')}
          </p>
          {status === 'error' && (
            <p role="alert" className="mt-1 text-xs text-destructive">
              {t(
                'pegolotti.menu.93f0a6fb3a84',
                'The preview could not be saved. Restart the import in My Menu.'
              )}
            </p>
          )}
        </div>
        <Button
          size="xs"
          variant={saved ? 'outline' : 'default'}
          onClick={saved ? open : () => void confirm()}
          disabled={status === 'saving'}
        >
          {saved
            ? t('pegolotti.menu.60faf7c5ba60', 'Open My Menu')
            : status === 'saving'
              ? t('pegolotti.menu.587e36ef08e5', 'Saving…')
              : t('pegolotti.menu.9f8753cf6ee3', 'Save menu')}
        </Button>
      </CardContent>
    </Card>
  )
}
