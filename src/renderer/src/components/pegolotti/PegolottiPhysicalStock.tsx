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
          <h2 className="text-base font-semibold">Inventaire du magasin</h2>
          <p className="text-sm text-muted-foreground">
            Soldes des articles d’après les comptages et les mouvements enregistrés.
          </p>
        </div>
        {inventory && (
          <PegolottiStoreArticlePicker
            listProducts={inventory.listProducts}
            onSelect={setSelected}
            label={selected ? 'Changer d’article' : 'Choisir un article du magasin'}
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
            Rechercher dans l’inventaire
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
              placeholder="Rechercher dans l’inventaire"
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
                      ? 'Registre du magasin'
                      : 'Inventaire importé'}
                  </p>
                )}
                {stock.identityStatus === 'unlinked' && (
                  <p className="text-xs text-muted-foreground">Article GPT à associer au magasin</p>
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
                      ? 'Solde à vérifier'
                      : 'Inventaire manquant'}
                  </Badge>
                )}
                {inventory &&
                  stock.origin === 'local-observation' &&
                  stock.identityStatus === 'linked' && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Ouvrir le registre de ${stock.name}`}
                      onClick={() => {
                        setSelected({ id: stock.productId, name: stock.name })
                        requestAnimationFrame(() => selectionHeading.current?.focus())
                      }}
                    >
                      Ouvrir le registre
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
            ? 'Aucun article ne correspond à la recherche.'
            : 'Aucun inventaire physique n’est enregistré.'}
        </p>
      )}
    </Card>
  )
}
