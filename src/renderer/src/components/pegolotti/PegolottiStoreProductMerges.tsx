import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type {
  PegolottiRestaurantStoreApi,
  PegolottiStoreProductDetails,
  PegolottiStoreProductMerge
} from '../../../../shared/pegolotti-restaurant-store'

function isActiveProfile(profileId: string | undefined): boolean {
  const state = useAppStore.getState()
  return state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
}

export function PegolottiStoreProductMerges({
  api,
  profileId,
  productId,
  refreshKey,
  onSeparated
}: {
  api: Pick<PegolottiRestaurantStoreApi, 'productMerges' | 'separateMerge'>
  profileId: string | undefined
  productId: string
  refreshKey: unknown
  onSeparated: (updated: PegolottiStoreProductDetails) => void
}) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [merges, setMerges] = useState<PegolottiStoreProductMerge[]>([])
  const [confirming, setConfirming] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const isCurrent = () => isActiveProfile(profileId)

  useEffect(() => {
    const load = api.productMerges
    if (!load || !profileId) {
      return
    }
    let active = true
    const isCurrent = () => isActiveProfile(profileId)
    void load(productId).then(
      (result) => {
        if (active && isCurrent()) {
          setMerges(result)
        }
      },
      () => {
        if (active && isCurrent()) {
          setMerges([])
        }
      }
    )
    return () => {
      active = false
    }
  }, [api, productId, profileId, refreshKey, reload])

  const separate = api.separateMerge
  if (!merges.length || !separate) {
    return null
  }
  const origins: Record<PegolottiStoreProductMerge['origin'], string> = {
    review: t('pegolotti.productMerges.originReview', 'Products Agent review'),
    consolidation: t('pegolotti.productMerges.originConsolidation', 'Same purchases'),
    'purchase-alias': t('pegolotti.productMerges.originAlias', 'Same purchase label'),
    'purchase-identity': t('pegolotti.productMerges.originIdentity', 'Same supplier reference'),
    'commercial-identity': t('pegolotti.productMerges.originCommercial', 'Same commercial product')
  }
  return (
    <section className="space-y-2 border-t border-border pt-4">
      <h3 className="text-base font-semibold">
        {t('pegolotti.productMerges.title', 'Items merged into this sheet')}
      </h3>
      <p className="text-sm text-muted-foreground">
        {t(
          'pegolotti.productMerges.description',
          'If two different products were merged, separate them: each gets back its references and purchases, and they will not be merged again.'
        )}
      </p>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {t('pegolotti.productMerges.failed', 'The items could not be separated.')}
        </p>
      )}
      <ul className="divide-y divide-border rounded-md border border-border">
        {merges.map((merge) => (
          <li
            key={merge.id}
            className="flex flex-wrap items-start justify-between gap-2 px-3 py-2.5"
          >
            <div className="min-w-0 space-y-0.5">
              <p className="text-sm font-medium wrap-anywhere">{merge.sourceName}</p>
              <p className="text-xs text-muted-foreground">
                {[
                  new Date(merge.mergedAt).toLocaleString(locale, {
                    dateStyle: 'medium',
                    timeStyle: 'short'
                  }),
                  origins[merge.origin]
                ].join(' · ')}
              </p>
              {merge.reason && (
                <p className="line-clamp-2 text-xs wrap-anywhere text-muted-foreground">
                  {merge.reason}
                </p>
              )}
            </div>
            {confirming === merge.id ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => setConfirming(null)}
                >
                  {t('pegolotti.productMerges.cancel', 'Cancel')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  disabled={pending}
                  onClick={async () => {
                    if (pending || !isCurrent()) {
                      return
                    }
                    setPending(true)
                    setFailed(false)
                    await finishPegolottiAction(
                      async () => {
                        try {
                          const updated = await separate(productId, merge.id)
                          if (isCurrent()) {
                            setConfirming(null)
                            onSeparated(updated)
                          }
                        } catch {
                          if (isCurrent()) {
                            setFailed(true)
                          }
                        }
                      },
                      () => {
                        setPending(false)
                        setReload((value) => value + 1)
                      }
                    )
                  }}
                >
                  {t('pegolotti.productMerges.confirm', 'Confirm separation')}
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() => setConfirming(merge.id)}
              >
                {t('pegolotti.productMerges.separate', 'Separate')}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
