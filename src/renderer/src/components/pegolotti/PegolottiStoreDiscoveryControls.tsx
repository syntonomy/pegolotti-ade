import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { Inbox } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import type { PegolottiSupplierDiscoveryApi } from '../../../../shared/pegolotti-supplier-discovery'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiStoreDiscoveryControls({
  api,
  profileId,
  productId
}: {
  api: PegolottiSupplierDiscoveryApi
  profileId: string
  productId: string
}) {
  const t = useTranslate()
  const watchId = useId()
  const [product, setProduct] = useState<Awaited<ReturnType<typeof api.product>>>()
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [readFailed, setReadFailed] = useState(false)
  const [revision, setRevision] = useState(0)

  useEffect(
    () =>
      api.onChanged((changedProfileId) => {
        if (profileId === changedProfileId) {
          setRevision((value) => value + 1)
        }
      }),
    [api, profileId]
  )

  useEffect(() => {
    let active = true
    void api.product({ profileId, productId }).then(
      (value) => {
        if (active) {
          setProduct(value)
          setReadFailed(false)
        }
      },
      () => {
        if (active) {
          setReadFailed(true)
        }
      }
    )
    return () => {
      active = false
    }
  }, [api, productId, profileId, revision])

  async function setEnabled(enabled: boolean): Promise<void> {
    if (!product || saving) {
      return
    }
    setSaving(true)
    setSaveFailed(false)
    await finishPegolottiAction(
      async () => {
        try {
          await api.savePreference({ profileId, productId, enabled })
          setProduct({ ...product, enabled })
        } catch {
          setSaveFailed(true)
        }
      },
      () => {
        setRevision((value) => value + 1)
        setSaving(false)
      }
    )
  }

  return (
    <section aria-label={t('pegolotti.desktop.7ca76664f67b', 'Offer search')} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2">
          <Switch
            id={watchId}
            checked={product?.enabled ?? false}
            disabled={!product || readFailed || saving}
            onCheckedChange={(enabled) => void setEnabled(enabled)}
          />
          <Label htmlFor={watchId}>{t('pegolotti.desktop.027a91c30e77', 'Offer monitoring')}</Label>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            requestPegolottiNavigation({
              destination: 'supplier-discovery',
              focus: { profileId, productId }
            })
          }
        >
          <Inbox aria-hidden="true" /> {t('pegolotti.desktop.5edf1e254584', 'New offers')}
        </Button>
      </div>
      {readFailed ? (
        <div className="flex items-center gap-1.5 text-xs">
          <p role="alert" className="text-destructive">
            {t('pegolotti.desktop.a74f7e96e5f9', 'Monitoring status unavailable.')}
          </p>
          <Button
            type="button"
            variant="link"
            size="xs"
            onClick={() => setRevision((value) => value + 1)}
          >
            {t('pegolotti.desktop.3dc7e30be148', 'Retry')}
          </Button>
        </div>
      ) : saveFailed ? (
        <p role="alert" className="text-xs text-destructive">
          {t('pegolotti.desktop.755d8d8a0d25', 'Monitoring could not be updated.')}
        </p>
      ) : product?.enabled && product.firstSearch ? (
        <p role="status" className="text-xs text-muted-foreground">
          {product.firstSearch === 'retrying'
            ? t(
                'pegolotti.desktop.firstWatchRetrying',
                'The first search failed. Pegolotti tries again in a few minutes.'
              )
            : t(
                'pegolotti.desktop.firstWatchFailed',
                'The first search failed. The daily monitoring at 9 a.m. will search again.'
              )}
        </p>
      ) : null}
    </section>
  )
}
