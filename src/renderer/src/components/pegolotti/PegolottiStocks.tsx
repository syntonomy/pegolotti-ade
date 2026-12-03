import { useState, type ReactNode } from 'react'
import { Pencil, Plus } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { PegolottiBasketStockTarget } from '../../../../shared/pegolotti-basket'
import type { PegolottiStockCorrectionProposal } from '../../../../shared/pegolotti-stock-chat'
import type {
  PegolottiCommercialModules,
  PegolottiSaveStorageZones,
  PegolottiStorageZone
} from '../../../../shared/pegolotti-commercial-modules'
import { formatPegolottiDate } from './pegolotti-format'
import { PegolottiPhysicalStock, type StockInventoryActions } from './PegolottiPhysicalStock'
import {
  PegolottiStorageZoneEditor,
  pegolottiStorageRegimes,
  pegolottiStorageUnits
} from './PegolottiStorageZoneEditor'
import { useTranslate } from '@/i18n/use-translate'

const units = new Map<string, string>(pegolottiStorageUnits)

function quantity(value: number | null | undefined, unit?: string | null): string {
  if (value == null) {
    return 'Non renseignée'
  }
  return [
    value.toLocaleString('fr-FR', { maximumFractionDigits: 6 }),
    unit && (units.get(unit) ?? unit)
  ]
    .filter(Boolean)
    .join(' ')
}

export function PegolottiStocks({
  modules,
  profileId,
  target,
  correction,
  initialQuery,
  renderAssistant,
  save,
  inventory
}: {
  modules: PegolottiCommercialModules
  profileId: string
  target?: PegolottiBasketStockTarget
  correction?: PegolottiStockCorrectionProposal
  initialQuery?: string
  renderAssistant?: (productId: string, name: string) => ReactNode
  save: (input: PegolottiSaveStorageZones) => Promise<void>
  inventory?: StockInventoryActions
}): React.JSX.Element {
  const t = useTranslate()
  const [editor, setEditor] = useState<{
    zone: PegolottiStorageZone | null
    trigger: HTMLButtonElement
  }>()
  const stock = modules.stock
  const zones = stock?.settings.zones ?? []
  const [showAll, setShowAll] = useState(false)
  const focus = showAll ? undefined : target
  const shownZones = focus ? zones.filter(({ id }) => id === focus.zoneId) : zones
  return (
    <Tabs defaultValue={focus ? 'storage' : 'physical'} className="gap-4">
      <TabsList aria-label={t('pegolotti.stocks.0000ba1b2c72', 'Stocks')}>
        <TabsTrigger value="physical">
          {t('pegolotti.stocks.b6497ac2b1f7', 'Physical stock')}
        </TabsTrigger>
        <TabsTrigger value="storage">
          {t('pegolotti.stocks.29d3e932ade4', 'Capacities')}
        </TabsTrigger>
      </TabsList>
      <TabsContent value="physical">
        <PegolottiPhysicalStock
          key={profileId}
          stocks={modules.physicalStock}
          profileId={profileId}
          inventory={inventory}
          correction={correction}
          initialQuery={initialQuery}
          renderAssistant={renderAssistant}
        />
      </TabsContent>
      <TabsContent value="storage" className="space-y-4">
        {focus && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <p className="font-medium">{focus.name}</p>
            <Button type="button" size="sm" variant="outline" onClick={() => setShowAll(true)}>
              {t('pegolotti.stocks.2b9fdc75a65e', 'View all capacities')}
            </Button>
          </div>
        )}
        {(!focus || focus.kind === 'zone' || shownZones.length > 0) && (
          <Card className="gap-0 py-0">
            <div className="flex flex-wrap items-start justify-between gap-3 p-4 @lg/pego:p-5">
              <div className="space-y-1">
                <h2 className="text-base font-semibold">
                  {t('pegolotti.stocks.99b9128aaae5', 'Storage zones')}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {t(
                    'pegolotti.stocks.320d6a5ef5a3',
                    'The My Store calculation checks available space for references linked to a zone.'
                  )}
                </p>
                {stock?.updatedAt && (
                  <p className="text-xs text-muted-foreground">
                    {t('pegolotti.stocks.b84de3757aeb', 'Last confirmation on')}{' '}
                    {formatPegolottiDate(stock.updatedAt)}
                  </p>
                )}
              </div>
              <Button
                size="sm"
                onClick={(event) => setEditor({ zone: null, trigger: event.currentTarget })}
              >
                <Plus aria-hidden="true" /> {t('pegolotti.stocks.fb8514c0793e', 'Add zone')}
              </Button>
            </div>
            {shownZones.length > 0 ? (
              <ul className="divide-y divide-border border-t border-border">
                {shownZones.map((zone) => (
                  <li
                    key={zone.id}
                    className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3 @lg/pego:px-5"
                  >
                    <div className="min-w-0 flex-1 basis-32">
                      <p className="text-sm font-medium wrap-anywhere">{zone.name || zone.id}</p>
                      {zone.storageRegime && (
                        <p className="text-xs text-muted-foreground">
                          {
                            pegolottiStorageRegimes.find(
                              ([value]) => value === zone.storageRegime
                            )?.[1]
                          }
                        </p>
                      )}
                    </div>
                    <dl className="flex flex-wrap gap-x-5 gap-y-2 text-sm tabular-nums">
                      <div>
                        <dt className="text-xs text-muted-foreground">
                          {t('pegolotti.stocks.a47f943318e7', 'Capacity')}
                        </dt>
                        <dd>{quantity(zone.capacity, zone.unit)}</dd>
                      </div>
                      <div>
                        <dt className="text-xs text-muted-foreground">
                          {t('pegolotti.stocks.97b5c22ce6fb', 'Occupancy')}
                        </dt>
                        <dd>{quantity(zone.occupied, zone.unit)}</dd>
                      </div>
                    </dl>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={t('pegolotti.stocks.e547f7587ef0', 'Edit {{value0}}', {
                        value0: zone.name || zone.id
                      })}
                      onClick={(event) => setEditor({ zone, trigger: event.currentTarget })}
                    >
                      <Pencil aria-hidden="true" /> {t('pegolotti.stocks.37bf9918b7b2', 'Edit')}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p
                role="status"
                className="border-t border-border px-4 py-4 text-sm text-muted-foreground @lg/pego:px-5"
              >
                {focus
                  ? t('pegolotti.stocks.f1d836786f4e', 'This zone is unavailable.')
                  : t('pegolotti.stocks.22035d097f74', 'No storage zones provided.')}
              </p>
            )}
          </Card>
        )}
        {focus?.kind === 'package' && (
          <Card className="flex flex-wrap items-start gap-3 p-4 text-sm">
            <p role="status">
              {t(
                'pegolotti.stocks.f32d32d6434e',
                'The space required by this package still needs to be provided.'
              )}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                requestPegolottiNavigation({
                  destination: 'catalogue',
                  supplierId: focus.supplierId,
                  productId: focus.supplierProductId
                })
              }
            >
              {t('pegolotti.stocks.4146a722025a', 'View supplier reference')}
            </Button>
          </Card>
        )}
      </TabsContent>
      {editor && (
        <PegolottiStorageZoneEditor
          zone={editor.zone}
          trigger={editor.trigger}
          onClose={() => setEditor(undefined)}
          onSave={(zone, commandId) =>
            save({
              expectedRevision: stock?.revision ?? 0,
              zones: editor.zone
                ? zones.map((current) => (current.id === zone.id ? zone : current))
                : [...zones, zone],
              commandId
            })
          }
        />
      )}
    </Tabs>
  )
}
