import { useEffect, useId, useState } from 'react'
import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiStoreSearchSettings } from '../../../../shared/pegolotti-restaurant-store'

function isActiveProfile(profileId: string): boolean {
  const state = useAppStore.getState()
  return state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
}

/** Lets the owner keep or drop archived suppliers' last imported catalogues from the review. */
export function PegolottiStoreCatalogueScope({ profileId }: { profileId: string }) {
  const t = useTranslate()
  const switchId = useId()
  const api = window.api?.pegolotti?.restaurantStore
  const [settings, setSettings] = useState<PegolottiStoreSearchSettings>()
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const load = api?.searchSettings
    if (!load) {
      return
    }
    let active = true
    void load().then(
      (result) => {
        if (active && isActiveProfile(profileId)) {
          setSettings(result)
        }
      },
      () => undefined
    )
    return () => {
      active = false
    }
  }, [api, profileId])

  const save = api?.setSearchSettings
  if (!settings || !save) {
    return null
  }
  return (
    <section className="space-y-1 rounded-lg border border-border bg-card px-4 py-3">
      <div className="flex items-center gap-2">
        <Switch
          id={switchId}
          checked={settings.archivedCatalogues}
          disabled={saving}
          onCheckedChange={async (archivedCatalogues) => {
            if (saving || !isActiveProfile(profileId)) {
              return
            }
            setSaving(true)
            setFailed(false)
            await finishPegolottiAction(
              async () => {
                try {
                  const saved = await save({ archivedCatalogues })
                  if (isActiveProfile(profileId)) {
                    setSettings(saved)
                  }
                } catch {
                  if (isActiveProfile(profileId)) {
                    setFailed(true)
                  }
                }
              },
              () => setSaving(false)
            )
          }}
        />
        <Label htmlFor={switchId}>
          {t(
            'pegolotti.storeSearch.archivedCatalogues',
            'Also search the catalogues of archived suppliers'
          )}
        </Label>
      </div>
      <p className="text-sm text-muted-foreground">
        {t(
          'pegolotti.storeSearch.archivedCataloguesHelp',
          'The Products Agent compares your items with the last catalogue imported from these suppliers. Their cart and orders stay closed.'
        )}
      </p>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {t('pegolotti.storeSearch.failed', 'This setting could not be saved.')}
        </p>
      )}
    </section>
  )
}
