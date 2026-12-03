import { ArrowRight, ChevronRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import type {
  PegolottiCataloguePriceLink,
  PegolottiCatalogueProduct
} from '../../../../shared/pegolotti-catalogue'
import { formatPegolottiDate, pegolottiPriceSourceLabels } from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

type Props = {
  product: Pick<PegolottiCatalogueProduct, 'id' | 'supplierId' | 'observedAt'>
  read: NonNullable<NonNullable<Window['api']['pegolotti']>['cataloguePriceLinks']>
  inline?: boolean
}

export function PegolottiCataloguePriceLinks(props: Props) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  if (props.inline) {
    return <CataloguePriceLinkContent {...props} />
  }
  return (
    <Collapsible
      className="group/product-price rounded-md border border-border"
      open={open}
      onOpenChange={setOpen}
    >
      <CollapsibleTrigger variant="summary" className="justify-start">
        <ChevronRight
          aria-hidden="true"
          className="size-4 group-data-[state=open]/product-price:rotate-90"
        />
        {t('pegolotti.prices.ef7ccb4b3005', 'Changes for this reference')}
      </CollapsibleTrigger>
      <CollapsibleContent>{open && <CataloguePriceLinkContent {...props} />}</CollapsibleContent>
    </Collapsible>
  )
}

function CataloguePriceLinkContent({ product, read, inline }: Props) {
  const t = useTranslate()
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const { id: productId, supplierId, observedAt } = product
  const scope = JSON.stringify([profileId, supplierId, productId, observedAt])
  const [loaded, setLoaded] = useState<{
    scope: string
    links: PegolottiCataloguePriceLink[] | null
  }>()
  useEffect(() => {
    if (!profileId) {
      return
    }
    let current = true
    const finish = (links: PegolottiCataloguePriceLink[] | null) => {
      if (current) {
        setLoaded({ scope, links })
      }
    }
    void read({ profileId, supplierId, productId }).then(finish, () => finish(null))
    return () => {
      current = false
    }
  }, [profileId, productId, read, scope, supplierId])

  const links = loaded?.scope === scope ? loaded.links : undefined
  if (profileId && links?.length) {
    return (
      <ul
        className={cn('divide-y divide-border', !inline && 'px-3 pb-2')}
        aria-label={t('pegolotti.prices.0242f5b0f617', 'Changes by source')}
      >
        {links.map(({ source, observedAt, focus }) => (
          <li key={source} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
            <span className="text-xs text-muted-foreground">{formatPegolottiDate(observedAt)}</span>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => {
                const state = useAppStore.getState()
                if (
                  state.activeOrcaProfileId === profileId &&
                  !state.orcaProfileSwitching &&
                  focus.profileId === profileId &&
                  focus.supplierId === supplierId
                ) {
                  requestPegolottiNavigation({
                    destination: 'prices',
                    supplierId,
                    priceFocus: focus
                  })
                }
              }}
            >
              {pegolottiPriceSourceLabels[source]} <ArrowRight aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
    )
  }
  return (
    <p role="status" className={cn('text-xs text-muted-foreground', !inline && 'px-3 pb-3')}>
      {!profileId || links === null
        ? t('pegolotti.prices.aaaf7ccb6317', 'Tracking is unavailable for this reference.')
        : links === undefined
          ? t('pegolotti.prices.4dff0e6df327', 'Searching changes…')
          : t('pegolotti.prices.84674e94420e', 'No verified price changes for this reference.')}
    </p>
  )
}
