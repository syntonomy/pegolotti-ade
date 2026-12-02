import { Inbox } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import type { PegolottiSupplierDiscoveryApi } from '../../../../shared/pegolotti-supplier-discovery'

export function PegolottiStoreDiscoveryControls({
  api,
  profileId,
  productId
}: {
  api: PegolottiSupplierDiscoveryApi
  profileId: string
  productId: string
}) {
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
    try {
      await api.savePreference({ profileId, productId, enabled })
      setProduct({ ...product, enabled })
    } catch {
      setSaveFailed(true)
    } finally {
      setRevision((value) => value + 1)
      setSaving(false)
    }
  }

  return (
    <section aria-label="Recherche d’offres" className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2">
          <Switch
            id={watchId}
            checked={product?.enabled ?? false}
            disabled={!product || readFailed || saving}
            onCheckedChange={(enabled) => void setEnabled(enabled)}
          />
          <Label htmlFor={watchId}>Veille des offres</Label>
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
          <Inbox aria-hidden="true" /> Nouvelles offres
        </Button>
      </div>
      {readFailed ? (
        <div className="flex items-center gap-1.5 text-xs">
          <p role="alert" className="text-destructive">
            État de la veille indisponible.
          </p>
          <Button
            type="button"
            variant="link"
            size="xs"
            onClick={() => setRevision((value) => value + 1)}
          >
            Réessayer
          </Button>
        </div>
      ) : saveFailed ? (
        <p role="alert" className="text-xs text-destructive">
          La veille n’a pas pu être mise à jour.
        </p>
      ) : null}
    </section>
  )
}
