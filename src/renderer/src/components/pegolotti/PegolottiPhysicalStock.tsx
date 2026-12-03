import { useId, useRef, useState, type ReactNode } from 'react'
import { Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type {
  PegolottiCommercialModulesApi,
  PegolottiPhysicalStock
} from '../../../../shared/pegolotti-commercial-modules'
import type {
  PegolottiRestaurantStoreApi,
  PegolottiStoreProduct
} from '../../../../shared/pegolotti-restaurant-store'
import type { PegolottiStockCorrectionProposal } from '../../../../shared/pegolotti-stock-chat'
import { formatPegolottiDate, formatPegolottiStockQuantity } from './pegolotti-format'
import { pegolottiRecordSearch } from './pegolotti-record-filters'
import { PegolottiInventoryObservation } from './PegolottiInventoryObservation'
import { PegolottiStoreArticlePicker } from './PegolottiStoreArticlePicker'
import { pegolottiStorageUnits } from './PegolottiStorageZoneEditor'
import { useTranslate } from '@/i18n/use-translate'

export type StockInventoryActions = {
  api: Pick<PegolottiCommercialModulesApi, 'readInventory' | 'recordInventory'>
  listProducts: PegolottiRestaurantStoreApi['listProducts']
  onRecorded: () => void
}

const units = new Map<string, string>([...pegolottiStorageUnits, ['piece', 'pièce(s)']])

export function PegolottiPhysicalStock({
  stocks,
  inventory,
  correction,
  initialQuery = '',
  renderAssistant,
  profileId
}: {
  stocks: PegolottiPhysicalStock[] | null
  inventory?: StockInventoryActions
  correction?: PegolottiStockCorrectionProposal
  initialQuery?: string
  renderAssistant?: (productId: string, name: string) => ReactNode
  profileId: string
}) {
  const t = useTranslate()
  const searchId = useId()
  const selectionHeading = useRef<HTMLHeadingElement>(null)
  const [query, setQuery] = useState(initialQuery)
  const [selected, setSelected] = useState<
    | (Pick<PegolottiStoreProduct, 'id' | 'name'> & {
        correction?: PegolottiStockCorrectionProposal
      })
    | undefined
  >(() => correction && { id: correction.productId, name: correction.name, correction })
  const matches = pegolottiRecordSearch(query)
  const visible = stocks?.filter((stock) => matches(stock.name)) ?? []
  return (
    <Card className="gap-0 py-0">
      <div className="flex flex-wrap items-end justify-between gap-4 p-4 @lg/pego:p-5">
        <div className="space-y-1">
          <h2 className="text-base font-semibold">
            {t('pegolotti.stocks.acdeb6bcc7b0', 'Store inventory')}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t(
              'pegolotti.stocks.8c964ca15dd3',
              'Item balances based on saved counts and movements.'
            )}
          </p>
        </div>
        {inventory && (
          <PegolottiStoreArticlePicker
            listProducts={inventory.listProducts}
            onSelect={setSelected}
            label={
              selected
                ? t('pegolotti.stocks.4470bad964c0', 'Change item')
                : t('pegolotti.stocks.9e76b3edb387', 'Choose a store item')
            }
            searchLabel="Rechercher un article à inventorier"
            icon={Search}
            showUnit
          />
        )}
      </div>
      {inventory && selected && (
        <div className="space-y-3 border-t border-border px-4 py-3 @lg/pego:px-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3
              ref={selectionHeading}
              tabIndex={-1}
              className="text-sm font-semibold wrap-anywhere"
            >
              {selected.name}
            </h3>
            {renderAssistant?.(selected.id, selected.name)}
          </div>
          <PegolottiInventoryObservation
            key={JSON.stringify([profileId, selected.id, selected.correction])}
            api={inventory.api}
            profileId={profileId}
            productId={selected.id}
            proposal={selected.correction}
            onRecorded={inventory.onRecorded}
          />
        </div>
      )}
      {!!stocks?.length && (
        <div className="border-t border-border px-4 py-3 @lg/pego:px-5">
          <Label htmlFor={searchId} className="sr-only">
            {t('pegolotti.stocks.fdcb9a0b703f', 'Search inventory')}
          </Label>
          <div className="relative w-full max-w-xs">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              id={searchId}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('pegolotti.stocks.fdcb9a0b703f', 'Search inventory')}
              className="pl-9"
            />
          </div>
        </div>
      )}
      {visible.length ? (
        <ul className="divide-y divide-border border-t border-border">
          {visible.map((stock) => (
            <li
              key={`${stock.productId}:${stock.unit}`}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 @lg/pego:px-5"
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium wrap-anywhere">{stock.name}</p>
                {stock.origin && (
                  <p className="text-xs text-muted-foreground">
                    {stock.origin === 'local-observation'
                      ? t('pegolotti.stocks.a31806ef3f8a', 'Store register')
                      : t('pegolotti.stocks.6269f3478f95', 'Inventory imported')}
                  </p>
                )}
                {stock.identityStatus === 'unlinked' && (
                  <p className="text-xs text-muted-foreground">
                    {t('pegolotti.stocks.b956a4f758ae', 'GPT item to match to the store')}
                  </p>
                )}
                {stock.observedAt && (
                  <p className="text-xs text-muted-foreground">
                    {formatPegolottiDate(stock.observedAt)}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {stock.status === 'known' && stock.quantity !== null ? (
                  <span className="text-sm font-medium tabular-nums">
                    {formatPegolottiStockQuantity(stock.quantity)}{' '}
                    {units.get(stock.unit) ?? stock.unit}
                  </span>
                ) : (
                  <Badge variant={stock.status === 'invalid_balance' ? 'warning' : 'secondary'}>
                    {stock.status === 'invalid_balance'
                      ? t('pegolotti.stocks.a10c61a99a9d', 'Balance to verify')
                      : t('pegolotti.stocks.c87d2924a76e', 'Missing inventory')}
                  </Badge>
                )}
                {inventory &&
                  stock.origin === 'local-observation' &&
                  stock.identityStatus === 'linked' && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={t(
                        'pegolotti.stocks.fd58c0378f98',
                        'Open register for {{value0}}',
                        { value0: stock.name }
                      )}
                      onClick={() => {
                        setSelected({ id: stock.productId, name: stock.name })
                        requestAnimationFrame(() => selectionHeading.current?.focus())
                      }}
                    >
                      {t('pegolotti.stocks.b2dab04ff7dd', 'Open register')}
                    </Button>
                  )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p
          role="status"
          className="border-t border-border px-4 py-4 text-sm text-muted-foreground @lg/pego:px-5"
        >
          {stocks?.length
            ? t('pegolotti.stocks.774fd8eb8f86', 'No items match the search.')
            : t('pegolotti.stocks.18d94de369cb', 'No physical inventory saved.')}
        </p>
      )}
    </Card>
  )
}
