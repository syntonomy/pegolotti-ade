import { ArrowRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store'
import type { PegolottiCatalogueProduct } from '../../../../shared/pegolotti-catalogue'
import { useTranslate } from '@/i18n/use-translate'

type Props = {
  product: Pick<PegolottiCatalogueProduct, 'id' | 'supplierId'>
  read: NonNullable<NonNullable<Window['api']['pegolotti']>['catalogueStoreTarget']>
}

export function PegolottiCatalogueStoreLink({ product, read }: Props): React.JSX.Element | null {
  const t = useTranslate()
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const { supplierId, id: productId } = product
  const scope = JSON.stringify([profileId, supplierId, productId])
  const [loaded, setLoaded] = useState<{ scope: string; storeProductId: string | null }>()
  const [opening, setOpening] = useState(false)
  const mounted = useMountedRef()
  useEffect(() => {
    if (!profileId) {
      return
    }
    let current = true
    void read({ profileId, supplierId, productId }).then(
      (storeProductId) => {
        if (current) {
          setLoaded({ scope, storeProductId })
        }
      },
      () => {}
    )
    return () => {
      current = false
    }
  }, [productId, profileId, read, scope, supplierId])

  const storeProductId = loaded?.scope === scope ? loaded.storeProductId : null
  if (!profileId || !storeProductId) {
    return null
  }
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={opening}
      onClick={async () => {
        setOpening(true)
        const current = await read({ profileId, supplierId, productId }).catch(() => null)
        if (!mounted.current) {
          return
        }
        setOpening(false)
        const state = useAppStore.getState()
        if (state.orcaProfileSwitching || state.activeOrcaProfileId !== profileId) {
          return
        }
        if (current !== storeProductId) {
          setLoaded({ scope, storeProductId: current })
          toast.info(t('pegolotti.catalogue.edb23afe02b8', 'The link to My Store changed.'))
          return
        }
        requestPegolottiNavigation({
          destination: 'store',
          focus: { profileId, productId: current }
        })
      }}
    >
      {t('pegolotti.catalogue.d1f7e84a1031', 'View in My Store')} <ArrowRight aria-hidden="true" />
    </Button>
  )
}
