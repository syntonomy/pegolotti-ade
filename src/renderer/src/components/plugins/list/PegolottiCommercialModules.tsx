import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  Box,
  ChartColumn,
  Inbox,
  Receipt,
  ShoppingBasket,
  Wallet,
  type LucideIcon
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Switch } from '@/components/ui/switch'
import { useMountedRef } from '@/hooks/useMountedRef'
import {
  PEGOLOTTI_BUSINESS_PAGES,
  type PegolottiBusinessRoute
} from '../../../../../shared/pegolotti-business-modules'
import type {
  PegolottiCommercialExtension,
  PegolottiCommercialExtensionId
} from '../../../../../shared/pegolotti-commercial-extensions'
import { useTranslate } from '@/i18n/use-translate'
import { pegolottiBusinessPageTitles } from '@/lib/pegolotti-business-page-titles'

const moduleIcons = {
  stocks: Box,
  treasury: Wallet,
  recipes: BookOpen,
  pos: Receipt,
  preparation: ShoppingBasket,
  'supplier-discovery': Inbox,
  statistics: ChartColumn
} satisfies Record<PegolottiCommercialExtensionId, LucideIcon>

const modulePages = PEGOLOTTI_BUSINESS_PAGES.filter(
  ({ extensionId }, index, pages) =>
    extensionId !== undefined &&
    pages.findIndex((page) => page.extensionId === extensionId) === index
)
const statusLabels = {
  active: 'Actif',
  pending: 'À valider',
  disabled: 'Désactivé',
  available: 'À installer',
  unverified: 'Provenance à vérifier',
  unavailable: 'Indisponible'
} satisfies Record<PegolottiCommercialExtension['status'], string>

export function PegolottiCommercialModules({
  modules,
  failed,
  busyPluginKeys,
  manageable,
  removable,
  onOpenModule,
  onInstalled,
  onReview,
  onToggle,
  onRemove
}: {
  modules: readonly PegolottiCommercialExtension[]
  failed?: boolean
  busyPluginKeys: ReadonlySet<string>
  manageable: ReadonlySet<string>
  removable: ReadonlySet<string>
  onOpenModule?: (route: PegolottiBusinessRoute) => void
  onInstalled: (pluginKey: string) => Promise<void>
  onReview: (pluginKey: string) => void
  onToggle: (pluginKey: string) => void
  onRemove: (pluginKey: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const pageTitles = pegolottiBusinessPageTitles(t)
  const [busy, setBusy] = useState<PegolottiCommercialExtensionId | null>(null)
  const [error, setError] = useState<PegolottiCommercialExtensionId | null>(null)
  const mounted = useMountedRef()
  const install = window.api.pegolotti?.installCommercialExtension
  const byId = new Map(modules.map((module) => [module.id, module]))

  const installModule = async (id: PegolottiCommercialExtensionId) => {
    if (!install) {
      return
    }
    setBusy(id)
    setError(null)
    await finishPegolottiAction(
      async () => {
        try {
          const pluginKey = await install(id)
          if (mounted.current) {
            await onInstalled(pluginKey)
          }
        } catch {
          if (mounted.current) {
            setError(id)
          }
        }
      },
      () => {
        if (mounted.current) {
          setBusy(null)
        }
      }
    )
  }

  if (failed) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {t('pegolotti.extensions.f79fbc5e7102', 'Could not read Pegolotti extensions.')}
      </p>
    )
  }

  return (
    <section
      aria-label={t('pegolotti.extensions.3c5dfcc4698f', 'Pegolotti modules')}
      className="rounded-xl border border-border bg-card"
    >
      <ul className="divide-y divide-border">
        {modulePages.map(({ extensionId, route }) => {
          const title = pageTitles[route]
          const module = extensionId && byId.get(extensionId)
          if (!module) {
            return null
          }
          const { id, pluginKey, status } = module
          // Why: preserve the section's native return-focus target after a consent page.
          const actionAttributes = { 'data-plugin-row-name': '' }
          const changing = busyPluginKeys.has(pluginKey)
          const toggleable =
            manageable.has(pluginKey) && (status === 'active' || status === 'disabled')
          const label = statusLabels[status]
          const Icon = moduleIcons[id]
          return (
            <li
              key={id}
              data-plugin-key={pluginKey}
              className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 px-4 py-3.5"
            >
              <div className="flex min-w-0 flex-[1_1_18rem] items-start gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                  <Icon aria-hidden="true" className="size-4" />
                </span>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <h3 className="font-semibold wrap-anywhere">{title}</h3>
                    <Badge variant={status === 'active' ? 'secondary' : 'outline'}>{label}</Badge>
                  </div>
                  <p className="text-sm text-muted-foreground">{module.description}</p>
                  {error === id && (
                    <p role="alert" className="text-sm text-destructive">
                      {t(
                        'pegolotti.extensions.2e015769b63f',
                        'The extension could not be installed.'
                      )}
                    </p>
                  )}
                </div>
              </div>
              <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2.5">
                {status === 'available' && install && (
                  <Button
                    {...actionAttributes}
                    size="sm"
                    variant="outline"
                    aria-label={t('pegolotti.extensions.fafa9121b684', 'Install {{value0}}', {
                      value0: title
                    })}
                    disabled={busy !== null}
                    onClick={() => void installModule(id)}
                  >
                    {busy === id && <LoadingSpinner />}{' '}
                    {t('pegolotti.extensions.b9863cc67a47', 'Install')}
                  </Button>
                )}
                {status === 'pending' && manageable.has(pluginKey) && (
                  <Button
                    {...actionAttributes}
                    size="sm"
                    variant="outline"
                    aria-label={t('pegolotti.extensions.490e2520f142', 'Verify {{value0}}', {
                      value0: title
                    })}
                    disabled={changing}
                    onClick={() => onReview(pluginKey)}
                  >
                    {t('pegolotti.extensions.d966b9dac473', 'Verify')}
                  </Button>
                )}
                {status === 'unverified' && removable.has(pluginKey) && (
                  <Button
                    {...actionAttributes}
                    size="sm"
                    variant="outline"
                    aria-label={t(
                      'pegolotti.extensions.42652531b958',
                      'Remove copy of {{value0}}',
                      { value0: title }
                    )}
                    onClick={() => onRemove(pluginKey)}
                  >
                    {t('pegolotti.extensions.38b7704c7c2e', 'Remove installed copy')}
                  </Button>
                )}
                {toggleable && (
                  <Switch
                    aria-label={title}
                    disabled={changing}
                    checked={status === 'active'}
                    pending={changing ? 'saving' : undefined}
                    onCheckedChange={() => onToggle(pluginKey)}
                  />
                )}
                {status === 'active' && onOpenModule && (
                  <Button
                    {...actionAttributes}
                    size="sm"
                    variant="outline"
                    aria-label={t('pegolotti.extensions.a8962df3ae6e', 'Open {{value0}}', {
                      value0: title
                    })}
                    disabled={changing}
                    onClick={() => onOpenModule(route)}
                  >
                    {t('pegolotti.extensions.bbabd3bcaa92', 'Open')}{' '}
                    <ArrowRight aria-hidden="true" />
                  </Button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
