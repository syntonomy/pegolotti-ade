import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { Package, Pencil } from 'lucide-react'
import { useId, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  pegolottiSupplierName,
  type PegolottiSupplierDirectoryEntry
} from '../../../../shared/pegolotti'
import {
  PEGOLOTTI_STORE_RELATIONSHIP_LABELS,
  type PegolottiStoreComparisonCandidate,
  type PegolottiStoreProduct,
  type PegolottiStoreProductDetails
} from '../../../../shared/pegolotti-restaurant-store'
import { restaurantUnitLabels } from './PegolottiStoreSelect'
import { PegolottiDetailDialog } from './PegolottiDetailDialog'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiStoreProductPanel({
  details,
  preview,
  suppliers,
  quantity,
  actions,
  references,
  history,
  stock,
  loadFailed,
  onRetry,
  onRename,
  onClose,
  onCloseAutoFocus,
  children
}: {
  details: PegolottiStoreProductDetails | null
  preview?: PegolottiStoreProduct
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
  quantity?: ReactNode
  actions?: ReactNode
  references?: ReactNode
  history?: ReactNode
  stock?: ReactNode
  loadFailed: boolean
  onRetry: () => void
  onRename?: (name: string) => Promise<void>
  onClose: () => void
  onCloseAutoFocus?: (event: Event) => void
  children?: ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const product = details?.product ?? preview
  const purchasedFrom = details?.purchasedFrom
  const title = useRef<HTMLHeadingElement>(null)
  const nameField = useId()
  const [name, setName] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [renameFailed, setRenameFailed] = useState(false)
  const tabs = [
    {
      id: 'references',
      label: t('pegolotti.products.d8440aecd8f3', 'References'),
      content: references
    },
    {
      id: 'history',
      label: t('pegolotti.products.eecea43830a2', 'Orders'),
      content: history
    },
    {
      id: 'stock',
      label: t('pegolotti.products.90433b60bb39', 'Physical stock'),
      content: stock
    }
  ].filter(({ content }) => content != null && content !== false)
  return (
    <PegolottiDetailDialog
      onClose={onClose}
      className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl"
      onOpenAutoFocus={(event) => {
        event.preventDefault()
        title.current?.focus()
      }}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <DialogHeader className="shrink-0 space-y-3 px-4 py-4 pr-12 text-left sm:px-6 sm:pr-12">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted">
            <Package aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0 space-y-1">
            <DialogTitle ref={title} tabIndex={-1} className="wrap-anywhere text-xl outline-none">
              {product?.name ?? t('pegolotti.products.5f19a07f6a49', 'Store item')}
            </DialogTitle>
            <DialogDescription>
              {[
                product ? restaurantUnitLabels[product.unit] : 'Fiche article',
                purchasedFrom?.length &&
                  `Acheté chez ${purchasedFrom.map((id) => pegolottiSupplierName(id, suppliers)).join(', ')}`
              ]
                .filter(Boolean)
                .join(' · ')}
            </DialogDescription>
          </div>
        </div>
        {(quantity || actions) && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            {quantity && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <span className="text-sm font-medium">
                  {t('pegolotti.products.2cb4a46115c7', 'Quantity to purchase')}
                </span>
                {quantity}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {product && onRename && name === null && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setRenameFailed(false)
                    setName(product.name)
                  }}
                >
                  <Pencil aria-hidden="true" /> {t('pegolotti.products.52b9fda9dfe0', 'Rename')}
                </Button>
              )}
              {actions}
            </div>
          </div>
        )}
        {name !== null && product && onRename && (
          <form
            className="space-y-2"
            onSubmit={async (event) => {
              event.preventDefault()
              const next = name.trim()
              if (!next || next === product.name || renaming) {
                return
              }
              setRenaming(true)
              setRenameFailed(false)
              await finishPegolottiAction(
                async () => {
                  try {
                    await onRename(next)
                    setName(null)
                    requestAnimationFrame(() => title.current?.focus())
                  } catch {
                    setRenameFailed(true)
                  }
                },
                () => {
                  setRenaming(false)
                }
              )
            }}
          >
            <Label htmlFor={nameField}>{t('pegolotti.products.8ba26e3751fa', 'Item name')}</Label>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id={nameField}
                value={name}
                maxLength={240}
                required
                autoFocus
                disabled={renaming}
                onChange={(event) => setName(event.target.value)}
                className="min-w-32 flex-1"
              />
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={renaming}
                onClick={() => setName(null)}
              >
                {t('pegolotti.products.80d51e19eb6c', 'Cancel')}
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={renaming || !name.trim() || name.trim() === product.name}
              >
                {renaming
                  ? t('pegolotti.products.27da68991a55', 'Saving…')
                  : t('pegolotti.products.6efa04e9d390', 'Save name')}
              </Button>
            </div>
            {renameFailed && (
              <p role="alert" className="text-sm text-destructive">
                {t('pegolotti.products.8a099495c2bd', 'The name could not be saved.')}
              </p>
            )}
          </form>
        )}
      </DialogHeader>
      {(!details || loadFailed) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-4 sm:px-6">
          {loadFailed ? (
            <>
              <p role="alert" className="text-sm text-destructive">
                {details
                  ? t('pegolotti.products.a959cb284c4b', 'The sheet could not be refreshed.')
                  : t('pegolotti.products.9a0b42631b10', 'The item could not be loaded.')}
              </p>
              <Button type="button" size="sm" variant="outline" onClick={onRetry}>
                {t('pegolotti.products.d8a4d23eedbd', 'Retry')}
              </Button>
            </>
          ) : (
            <p role="status" className="text-sm text-muted-foreground">
              {t('pegolotti.products.265192067025', 'Loading item…')}
            </p>
          )}
        </div>
      )}
      {tabs.length > 0 && (
        <Tabs defaultValue="references" className="min-h-0 flex-1 gap-0">
          <div className="shrink-0 overflow-x-auto border-y border-border px-3 pb-1 sm:px-5">
            <TabsList
              variant="line"
              aria-label={t('pegolotti.products.b93759fee1cd', 'Item information')}
              className="min-w-max justify-start"
            >
              {tabs.map(({ id, label }) => (
                <TabsTrigger key={id} value={id}>
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          {tabs.map(({ id, content }) => (
            <TabsContent
              key={id}
              value={id}
              className="scrollbar-sleek min-h-0 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6"
            >
              {content}
            </TabsContent>
          ))}
        </Tabs>
      )}
      {children}
    </PegolottiDetailDialog>
  )
}

export function PegolottiStoreProductAlternatives({
  candidates,
  suppliers,
  onExamine
}: {
  candidates: readonly PegolottiStoreComparisonCandidate[] | undefined
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
  onExamine: (candidate: PegolottiStoreComparisonCandidate) => void
}) {
  const t = useTranslate()
  if (!candidates?.length) {
    return null
  }
  const reasonLabels = {
    'same-gtin': 'Code-barres commun',
    'same-consumer-unit': 'Unité identique, lot différent',
    'same-supplier-variant': 'Variante fournisseur, lot différent',
    'similar-name': 'Libellé proche'
  }
  return (
    <section className="space-y-2 border-t border-border pt-4">
      <h3 className="text-base font-semibold">
        {t('pegolotti.products.de54ab4b5f55', 'References to compare')}
      </h3>
      <p className="text-sm text-muted-foreground">
        {t(
          'pegolotti.products.unverifiedCandidates',
          'These remaining suggestions have not been verified by the Products Agent.'
        )}
      </p>
      <ul className="divide-y">
        {candidates.map((candidate) => {
          const { offer, reason, relationship } = candidate
          return (
            <li
              key={`${offer.supplierId}:${offer.id}`}
              className="flex flex-wrap items-start justify-between gap-2 py-3"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium">{offer.name}</p>
                <p className="text-xs text-muted-foreground">
                  {[
                    pegolottiSupplierName(offer.supplierId, suppliers),
                    reason !== 'similar-name' && relationship
                      ? PEGOLOTTI_STORE_RELATIONSHIP_LABELS[relationship]
                      : null,
                    offer.packaging,
                    reasonLabels[reason]
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={() => onExamine(candidate)}>
                {t('pegolotti.products.manualLink', 'Link manually')}
              </Button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
