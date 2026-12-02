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
import { formatPegolottiAmount } from './pegolotti-format'
import { PegolottiStoreSelect, restaurantUnitLabels } from './PegolottiStoreSelect'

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
    } finally {
      setSaving(false)
    }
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
              ? 'Modifier les conditions d’utilisation'
              : existing
                ? 'Modifier le lien'
                : 'Lier une référence fournisseur'}
          </DialogTitle>
          <DialogDescription>{product.name}</DialogDescription>
        </DialogHeader>
        {!existing && !candidate && !supplierId && (
          <p role="status" className="text-sm text-muted-foreground">
            Ajoute un fournisseur pour rechercher une référence.
          </p>
        )}
        {!existing && !candidate && supplierId && (
          <>
            <PegolottiStoreSelect
              label="Fournisseur"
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
              <Label htmlFor={queryId}>Produit ou référence</Label>
              <div className="flex gap-2">
                <Input
                  id={queryId}
                  value={draft}
                  maxLength={200}
                  onChange={(event) => setDraft(event.target.value)}
                />
                <Button type="submit" variant="outline">
                  Chercher
                </Button>
              </div>
            </form>
            {results ? (
              <>
                <ul className="scrollbar-sleek max-h-48 divide-y divide-border overflow-y-auto rounded-md border border-border">
                  {results.products.map((candidate) => (
                    <li key={candidate.id}>
                      <Button
                        variant="ghost"
                        className="h-auto w-full justify-start px-3 py-2 text-start whitespace-normal aria-pressed:bg-primary/10"
                        aria-pressed={candidate.id === selected?.id}
                        onClick={() => {
                          if (candidate.id !== selected?.id) {
                            setQuantity('')
                          }
                          setSelected(candidate)
                        }}
                      >
                        <span className="min-w-0">
                          <span className="block">{candidate.name}</span>
                          <span className="block text-xs text-muted-foreground">
                            {[
                              candidate.reference,
                              candidate.packaging,
                              candidate.amountCents == null
                                ? null
                                : formatPegolottiAmount(candidate.amountCents)
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </span>
                      </Button>
                    </li>
                  ))}
                  {results.products.length === 0 && (
                    <li className="p-3 text-sm text-muted-foreground">
                      Aucune référence dans le catalogue local.
                    </li>
                  )}
                </ul>
                {results.total > pageSize && (
                  <div className="flex justify-between gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={offset === 0}
                      onClick={() => updateSearch(query, offset - pageSize)}
                    >
                      Précédent
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={offset + pageSize >= results.total}
                      onClick={() => updateSearch(query, offset + pageSize)}
                    >
                      Suivant
                    </Button>
                  </div>
                )}
              </>
            ) : (
              !error && (
                <p className="text-sm text-muted-foreground" role="status">
                  Recherche dans le catalogue…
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
              label="Type de lien"
              value={relationship}
              choices={kinds}
              onChange={setRelationship}
            />
            {relationship === 'autre_conditionnement' && (
              <p className="text-xs text-muted-foreground">
                Le produit est le même. Le contenu du colis change.
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={quantityId}>
                Quantité par colis en {restaurantUnitLabels[product.unit]}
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
                    ? 'Entre un nombre entier positif.'
                    : 'Entre un nombre positif.'
                  : 'Laisse vide si la quantité dans ton unité est inconnue.'}
              </p>
            </div>
          </>
        )}
        {relationship === 'alternative' && (
          <div className="space-y-1.5">
            <Label htmlFor={usageId}>
              Conditions d’utilisation <span className="text-muted-foreground">(facultatif)</span>
            </Label>
            <Textarea
              id={usageId}
              value={usageComment}
              maxLength={PEGOLOTTI_STORE_ALTERNATIVE_COMMENT_LIMIT}
              placeholder="Par exemple, en cas de rupture ou en promotion"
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
            Annuler
          </Button>
          <Button disabled={!canSave || saving} onClick={() => void save()}>
            {noteOnly ? 'Enregistrer les conditions' : 'Enregistrer le lien'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
