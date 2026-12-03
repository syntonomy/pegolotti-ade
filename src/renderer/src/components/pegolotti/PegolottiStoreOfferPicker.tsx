import { PegolottiStoreOfferCandidates } from './PegolottiStoreOfferCandidates'
import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  pegolottiSupplierName,
  type PegolottiLiveSupplierId,
  type PegolottiSupplierDirectoryEntry
} from '../../../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../../../shared/pegolotti-catalogue'
import {
  PEGOLOTTI_PROPOSAL_KINDS,
  PEGOLOTTI_STORE_ALTERNATIVE_COMMENT_LIMIT,
  PEGOLOTTI_STORE_RELATIONSHIP_LABELS,
  storeLinkRelationship,
  storeRelationshipLinkKind,
  type PegolottiStoreOfferLink,
  type PegolottiStoreProduct,
  type PegolottiStoreProductDetails,
  type PegolottiStoreProposalKind,
  type PegolottiStoreProposalScope
} from '../../../../shared/pegolotti-restaurant-store'

import { PegolottiStoreSelect, restaurantUnitLabels } from './PegolottiStoreSelect'
import { useTranslate } from '@/i18n/use-translate'

type Api = Pick<NonNullable<Window['api']['pegolotti']>, 'restaurantStore' | 'catalogueProducts'>
export type PegolottiStoreOfferPickerTarget =
  | 'new'
  | { existing: PegolottiStoreOfferLink }
  | {
      candidate: PegolottiCatalogueProduct
      proposal?: PegolottiStoreProposalScope
      initialRelationship?: PegolottiStoreProposalKind
      initialQuantity?: number | null
    }
  | null
const pageSize = 12
const kinds = PEGOLOTTI_PROPOSAL_KINDS.map((id) => ({
  id,
  name: PEGOLOTTI_STORE_RELATIONSHIP_LABELS[id]
}))

export function PegolottiStoreOfferPicker({
  api,
  suppliers,
  product,
  existing,
  candidate,
  proposal,
  initialRelationship,
  initialQuantity,
  onClose,
  onLinked
}: {
  api: Api
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
  product: PegolottiStoreProduct
  existing?: PegolottiStoreOfferLink
  candidate?: PegolottiCatalogueProduct
  proposal?: PegolottiStoreProposalScope
  initialRelationship?: PegolottiStoreProposalKind
  initialQuantity?: number | null
  onClose: () => void
  onLinked: (updated: PegolottiStoreProductDetails) => void
}): React.JSX.Element {
  const t = useTranslate()
  const queryId = useId()
  const quantityId = useId()
  const usageId = useId()
  const noteOnly = existing?.offer === null
  const trigger = useRef<HTMLElement>(null)
  const [chosenSupplier, setSupplier] = useState<PegolottiLiveSupplierId>()
  const supplierId = suppliers.find(({ id }) => id === chosenSupplier)?.id ?? suppliers[0]?.id
  const [draft, setDraft] = useState('')
  const [search, setSearch] = useState({ query: '', offset: 0 })
  const { query, offset } = search
  const [results, setResults] = useState<{
    products: PegolottiCatalogueProduct[]
    total: number
  } | null>(null)
  const [selected, setSelected] = useState<PegolottiCatalogueProduct | null>(
    existing?.offer ?? existing?.offerWhenLinked ?? candidate ?? null
  )
  const [relationship, setRelationship] = useState<PegolottiStoreProposalKind>(
    existing
      ? storeLinkRelationship(existing)
      : (initialRelationship ?? (candidate ? 'alternative' : 'identique'))
  )
  const startingQuantity = existing ? existing.quantityPerPack : initialQuantity
  const [quantity, setQuantity] = useState(startingQuantity == null ? '' : String(startingQuantity))
  const [usageComment, setUsageComment] = useState(existing?.usageComment ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const quantityPerPack = quantity.trim() ? Number(quantity.trim().replace(',', '.')) : null
  const invalidQuantity =
    !noteOnly &&
    quantityPerPack !== null &&
    (!/^\d+(?:[.,]\d+)?$/.test(quantity.trim()) ||
      quantityPerPack <= 0 ||
      quantityPerPack > 1_000_000 ||
      (product.unit === 'piece' && !Number.isInteger(quantityPerPack)))
  const canSave = Boolean(
    selected && (existing || candidate || selected.supplierId === supplierId) && !invalidQuantity
  )

  useEffect(() => {
    if (existing || candidate || !supplierId) {
      return
    }
    let active = true
    void api.catalogueProducts(supplierId, { ...search, limit: pageSize }).then(
      (next) => {
        if (active) {
          setResults(next)
        }
      },
      () => {
        if (active) {
          setError('Le catalogue n’a pas pu être chargé.')
        }
      }
    )
    return () => {
      active = false
    }
  }, [api, candidate, existing, supplierId, search])

  async function save(): Promise<void> {
    if (!selected || !canSave || saving) {
      return
    }
    setSaving(true)
    setError(null)
    return await finishPegolottiAction(
      async () => {
        try {
          if (noteOnly) {
            onLinked(
              await api.restaurantStore.setAlternativeComment(product.id, existing.id, usageComment)
            )
            return
          }
          onLinked(
            await api.restaurantStore.linkOffer({
              productId: product.id,
              supplierId: selected.supplierId,
              supplierProductId: selected.id,
              kind: storeRelationshipLinkKind(relationship),
              relationship,
              quantityPerPack,
              ...(relationship === 'alternative' && { usageComment }),
              ...(initialQuantity != null && { expectedPackQuantity: initialQuantity }),
              ...(proposal && { proposal })
            })
          )
        } catch (error) {
          setError(
            error instanceof Error
              ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
              : 'Le lien n’a pas pu être enregistré.'
          )
        }
      },
      () => {
        setSaving(false)
      }
    )
  }

  function updateSearch(nextQuery: string, nextOffset: number): void {
    setError(null)
    setResults(null)
    setSearch({ query: nextQuery, offset: nextOffset })
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) {
          onClose()
        }
      }}
    >
      <DialogContent
        scrollable
        busy={saving}
        overlayClassName="bg-foreground/55 dark:bg-background/70"
        className="border-border bg-card sm:max-w-xl"
        onOpenAutoFocus={() => {
          if (document.activeElement instanceof HTMLElement) {
            trigger.current = document.activeElement
          }
        }}
        onCloseAutoFocus={(event) => {
          if (trigger.current?.isConnected) {
            event.preventDefault()
            trigger.current.focus()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {noteOnly
              ? t('pegolotti.desktop.df818899330a', 'Edit terms of use')
              : existing
                ? t('pegolotti.desktop.1f107e6fc793', 'Edit link')
                : t('pegolotti.desktop.e20202fa9002', 'Link a supplier reference')}
          </DialogTitle>
          <DialogDescription>{product.name}</DialogDescription>
        </DialogHeader>
        {!existing && !candidate && !supplierId && (
          <p role="status" className="text-sm text-muted-foreground">
            {t('pegolotti.desktop.dec8e86308f5', 'Add a supplier to search for a reference.')}
          </p>
        )}
        {!existing && !candidate && supplierId && (
          <>
            <PegolottiStoreSelect
              label={t('pegolotti.desktop.050d1ea9ea33', 'Supplier')}
              value={supplierId}
              choices={suppliers}
              onChange={(id) => {
                setSelected(null)
                setQuantity('')
                updateSearch(draft.trim(), 0)
                setSupplier(id)
              }}
            />
            <form
              className="space-y-1.5"
              onSubmit={(event) => {
                event.preventDefault()
                setSelected(null)
                setQuantity('')
                updateSearch(draft.trim(), 0)
              }}
            >
              <Label htmlFor={queryId}>
                {t('pegolotti.desktop.debf06db4ae4', 'Product or reference')}
              </Label>
              <div className="flex gap-2">
                <Input
                  id={queryId}
                  value={draft}
                  maxLength={200}
                  onChange={(event) => setDraft(event.target.value)}
                />
                <Button type="submit" variant="outline">
                  {t('pegolotti.desktop.f2624c61d69a', 'Search')}
                </Button>
              </div>
            </form>
            {results ? (
              <PegolottiStoreOfferCandidates
                products={results.products}
                total={results.total}
                selectedId={selected?.id}
                offset={offset}
                pageSize={pageSize}
                onSelect={(candidate) => {
                  if (candidate.id !== selected?.id) {
                    setQuantity('')
                  }
                  setSelected(candidate)
                }}
                onPage={(next) => updateSearch(query, next)}
              />
            ) : (
              !error && (
                <p className="text-sm text-muted-foreground" role="status">
                  {t('pegolotti.desktop.6ef25a9f4c06', 'Searching catalogue…')}
                </p>
              )
            )}
          </>
        )}
        {selected && (
          <div className="rounded-md border border-border bg-muted/50 px-3 py-2">
            <p className="text-sm font-medium">{selected.name}</p>
            {candidate && (
              <p className="text-xs text-muted-foreground">
                {[
                  pegolottiSupplierName(candidate.supplierId, suppliers),
                  candidate.reference,
                  candidate.packaging
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
          </div>
        )}
        {!noteOnly && (
          <>
            <PegolottiStoreSelect
              label={t('pegolotti.desktop.96d6536895e4', 'Link type')}
              value={relationship}
              choices={kinds}
              onChange={setRelationship}
            />
            {relationship === 'autre_conditionnement' && (
              <p className="text-xs text-muted-foreground">
                {t(
                  'pegolotti.desktop.9573d5d5d741',
                  'The product is the same. The package contents change.'
                )}
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={quantityId}>
                {t('pegolotti.desktop.eca578ca092b', 'Quantity per package in')}{' '}
                {restaurantUnitLabels[product.unit]}
              </Label>
              <Input
                id={quantityId}
                inputMode="decimal"
                value={quantity}
                aria-invalid={invalidQuantity}
                aria-describedby={`${quantityId}-hint`}
                onChange={(event) => setQuantity(event.target.value)}
              />
              <p id={`${quantityId}-hint`} className="text-xs text-muted-foreground">
                {invalidQuantity
                  ? product.unit === 'piece'
                    ? t('pegolotti.desktop.9a072e70e310', 'Enter a positive whole number.')
                    : t('pegolotti.desktop.c3dd466105dd', 'Enter a positive number.')
                  : t(
                      'pegolotti.desktop.2cd4f1ba460c',
                      'Leave empty if the quantity in your unit is unknown.'
                    )}
              </p>
            </div>
          </>
        )}
        {relationship === 'alternative' && (
          <div className="space-y-1.5">
            <Label htmlFor={usageId}>
              {t('pegolotti.desktop.fb577a2b0ad0', 'Terms of use')}{' '}
              <span className="text-muted-foreground">
                {t('pegolotti.desktop.7d61d0ecb290', '(optional)')}
              </span>
            </Label>
            <Textarea
              id={usageId}
              value={usageComment}
              maxLength={PEGOLOTTI_STORE_ALTERNATIVE_COMMENT_LIMIT}
              placeholder={t(
                'pegolotti.desktop.b67081763807',
                'For example, when out of stock or on promotion'
              )}
              disabled={saving}
              onChange={(event) => setUsageComment(event.target.value)}
            />
          </div>
        )}
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" disabled={saving} onClick={onClose}>
            {t('pegolotti.desktop.622a072ac9d9', 'Cancel')}
          </Button>
          <Button disabled={!canSave || saving} onClick={() => void save()}>
            {noteOnly
              ? t('pegolotti.desktop.5bd5832d5864', 'Save terms')
              : t('pegolotti.desktop.aa8c1493255b', 'Save link')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
