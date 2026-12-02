import { useEffect, useId, useRef, useState } from 'react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type {
  PegolottiRecipeArchiveApi,
  PegolottiRecipeArchiveDetail,
  PegolottiRecipeCost,
  PegolottiRecipeDraftPreview,
  PegolottiRecipePreparationIssue
} from '../../../../shared/pegolotti-recipe-archive'
import type { PegolottiStoreUnit } from '../../../../shared/pegolotti-restaurant-store'
import type { PegolottiRecipePreparationFocus } from '../../../../shared/pegolotti-recipe-chat'
import { formatPegolottiAmount, formatPegolottiStockQuantity } from './pegolotti-format'
import { restaurantUnitLabels } from './PegolottiStoreSelect'

const issueMessages: Record<PegolottiRecipePreparationIssue['reason'], string> = {
  'wrong-target': 'Relis la version actuelle de la fiche.',
  'invalid-portions': 'Le nombre de portions de départ doit être documenté.',
  'unconfirmed-recipe': 'La fiche doit être confirmée.',
  'missing-ingredients': 'Aucun ingrédient renseigné.',
  'optional-ingredient': 'Ingrédient facultatif à préciser dans la fiche.',
  'sub-preparation-unsupported': 'Le besoin de cette sous-préparation doit être précisé.',
  'unconfirmed-quantity': 'Quantité ou unité à confirmer.',
  'unconfirmed-loss': 'Pertes à confirmer.',
  'missing-store-link': 'Article du magasin à confirmer.',
  'ambiguous-store-link': 'L’article du magasin doit être confirmé.',
  'unit-conversion-unsupported': 'L’unité du magasin est incompatible.',
  'quantity-outside-draft': 'La quantité dépasse la capacité d’une ligne.',
  'draft-capacity': 'La préparation peut contenir jusqu’à 40 articles.'
}

function storeQuantity(value: number, unit: PegolottiStoreUnit): string {
  const label = unit === 'piece' && value > 1 ? 'pièces' : restaurantUnitLabels[unit]
  return `${formatPegolottiStockQuantity(value)} ${label}`
}

export function PegolottiRecipeIssues({
  issues,
  detail
}: {
  issues: PegolottiRecipePreparationIssue[]
  detail: Extract<PegolottiRecipeArchiveDetail, { status: 'historical' }>
}) {
  return (
    <ul className="space-y-1 text-muted-foreground" aria-label="Besoins à préciser">
      {issues.map(({ ingredientId, reason }) => {
        const name = detail.ingredients.find(({ id }) => id === ingredientId)?.referenceName
        return (
          <li key={`${ingredientId}:${reason}`}>
            {name && `${name} · `}
            {issueMessages[reason]}
          </li>
        )
      })}
    </ul>
  )
}

function CostEstimate({
  cost,
  detail
}: {
  cost: PegolottiRecipeCost
  detail: Extract<PegolottiRecipeArchiveDetail, { status: 'historical' }>
}) {
  if (cost.status === 'blocked') {
    return <PegolottiRecipeIssues issues={cost.issues} detail={detail} />
  }
  if (cost.status === 'unavailable') {
    return <p role="alert">Le coût est indisponible. Relis la fiche.</p>
  }
  const { amountHtCents, portionHtCents, missingProducts } = cost
  return (
    <div className="space-y-1" role="status">
      {amountHtCents !== null && portionHtCents !== null ? (
        <p className="font-medium tabular-nums">
          {formatPegolottiAmount(amountHtCents)} HT · {formatPegolottiAmount(portionHtCents)} HT par
          portion
        </p>
      ) : (
        <p>Le coût total reste à confirmer.</p>
      )}
      <p className="text-muted-foreground">Estimation d’après les achats des 90 derniers jours.</p>
      {missingProducts.length > 0 && (
        <p className="text-muted-foreground">
          Prix HT ou quantités d’achat à confirmer pour {missingProducts.join(', ')}.
        </p>
      )}
    </div>
  )
}

export function PegolottiRecipePreparation({
  api,
  profileId,
  detail,
  initialPreparation
}: {
  api: PegolottiRecipeArchiveApi
  profileId: string
  detail: Extract<PegolottiRecipeArchiveDetail, { status: 'historical' }>
  initialPreparation?: PegolottiRecipePreparationFocus
}) {
  const portionsId = useId()
  const roundingId = useId()
  const section = useRef<HTMLElement>(null)
  const [portions, setPortions] = useState(
    String(initialPreparation?.portions ?? detail.declaredPortions ?? '')
  )
  const [preview, setPreview] = useState<PegolottiRecipeDraftPreview>()
  const [cost, setCost] = useState<PegolottiRecipeCost>()
  const [busy, setBusy] = useState<'preview' | 'save' | 'cost' | undefined>(
    initialPreparation ? 'preview' : undefined
  )
  const [failure, setFailure] = useState<'preview' | 'save' | 'cost'>()
  const [roundingAccepted, setRoundingAccepted] = useState(false)
  const [saved, setSaved] = useState<{ added: number; revision: string }>()
  const request = { profileId, target: detail.target, portions: Number(portions) }
  const hasAdditions =
    preview?.status === 'preview' && preview.lines.some(({ alreadyInDraft }) => !alreadyInDraft)

  useEffect(() => {
    if (!initialPreparation) {
      return
    }
    let current = true
    section.current?.scrollIntoView?.({ block: 'start' })
    void api
      .previewNeeds({ profileId, target: detail.target, portions: initialPreparation.portions })
      .then(
        (result) => {
          if (current) {
            setPreview(result)
            setBusy(undefined)
          }
        },
        () => {
          if (current) {
            setFailure('preview')
            setBusy(undefined)
          }
        }
      )
    return () => {
      current = false
    }
  }, [api, detail.target, initialPreparation, profileId])

  async function read(): Promise<void> {
    setFailure(undefined)
    setSaved(undefined)
    setPreview(undefined)
    setRoundingAccepted(false)
    setBusy('preview')
    try {
      setPreview(await api.previewNeeds(request))
    } catch {
      setFailure('preview')
    } finally {
      setBusy(undefined)
    }
  }

  async function confirm(): Promise<void> {
    if (preview?.status !== 'preview') {
      return
    }
    setBusy('save')
    setFailure(undefined)
    try {
      setSaved(
        await api.confirmNeeds({
          ...preview.recipe,
          expectedDraftRevision: preview.draftRevision,
          previewDigest: preview.previewDigest,
          roundingAccepted
        })
      )
    } catch {
      setFailure('save')
      setPreview(undefined)
    } finally {
      setBusy(undefined)
    }
  }

  async function estimate(): Promise<void> {
    setBusy('cost')
    setFailure(undefined)
    setCost(undefined)
    try {
      setCost(await api.estimateCost(request))
    } catch {
      setFailure('cost')
    } finally {
      setBusy(undefined)
    }
  }

  function openDraft(revision: string): void {
    requestPegolottiNavigation({
      destination: 'store',
      basketDraftChange: { kind: 'basket-draft-open', profileId, revision }
    })
  }

  return (
    <section
      ref={section}
      className="space-y-3 border-t border-border pt-3"
      aria-labelledby={`${portionsId}-heading`}
    >
      <h2 className="font-semibold" id={`${portionsId}-heading`}>
        Préparer les achats de cette fiche
      </h2>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy) {
            void read()
          }
        }}
      >
        <div className="space-y-1">
          <Label htmlFor={portionsId}>Portions souhaitées</Label>
          <Input
            id={portionsId}
            required
            type="number"
            step="any"
            min={0.001}
            max={100_000}
            value={portions}
            className="w-28"
            disabled={Boolean(busy)}
            onChange={(event) => {
              setPortions(event.target.value)
              setSaved(undefined)
              setPreview(undefined)
              setCost(undefined)
              setFailure(undefined)
            }}
          />
        </div>
        <Button type="submit" size="sm" variant="outline" disabled={Boolean(busy)}>
          Aperçu des besoins
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={Boolean(busy) || !(request.portions > 0 && request.portions <= 100_000)}
          onClick={() => void estimate()}
        >
          {busy === 'cost' ? 'Calcul du coût…' : 'Estimer le coût HT'}
        </Button>
      </form>
      {busy === 'preview' && <p role="status">Lecture des besoins…</p>}
      {failure === 'cost' && (
        <p role="alert">Le coût est indisponible. Réessaie depuis la fiche.</p>
      )}
      {cost && <CostEstimate cost={cost} detail={detail} />}
      {failure === 'preview' && (
        <p role="alert">L’aperçu est indisponible. Réessaie depuis la fiche.</p>
      )}
      {failure === 'save' && (
        <p role="alert">La préparation a changé ou est indisponible. Relance l’aperçu.</p>
      )}
      {preview?.status === 'unavailable' && (
        <p role="alert">La fiche est indisponible. Rouvre-la pour réessayer.</p>
      )}
      {preview?.status === 'blocked' && (
        <PegolottiRecipeIssues issues={preview.issues} detail={detail} />
      )}
      {preview?.status === 'preview' && !saved && (
        <div className="space-y-3">
          {initialPreparation?.previewDigest &&
            preview.recipe.portions === initialPreparation.portions &&
            preview.previewDigest !== initialPreparation.previewDigest && (
              <p role="status">
                L’aperçu a changé depuis le chat. Vérifie les quantités ci-dessous.
              </p>
            )}
          <ul className="divide-y divide-border" aria-label="Besoins de la fiche">
            {preview.lines.map((line) => (
              <li key={line.productId} className="flex flex-wrap justify-between gap-1 py-2">
                <span>{line.productName}</span>
                <span className="tabular-nums">
                  {storeQuantity(line.draftQuantity, line.unit)}
                  {line.existingQuantity !== undefined && (
                    <>
                      {' '}
                      · {storeQuantity(line.existingQuantity, line.unit)} déjà dans la préparation
                    </>
                  )}
                  {!line.alreadyInDraft && line.roundedUp && ' · Arrondi supérieur'}
                </span>
              </li>
            ))}
          </ul>
          {preview.requiresRoundingReview && (
            <div className="flex items-start gap-2">
              <Checkbox
                id={roundingId}
                checked={roundingAccepted}
                disabled={Boolean(busy)}
                onCheckedChange={(value) => setRoundingAccepted(value === true)}
              />
              <Label htmlFor={roundingId}>J’accepte les quantités arrondies.</Label>
            </div>
          )}
          {hasAdditions ? (
            <Button
              type="button"
              size="sm"
              disabled={Boolean(busy) || (preview.requiresRoundingReview && !roundingAccepted)}
              onClick={() => void confirm()}
            >
              {busy === 'save' ? 'Enregistrement…' : 'Ajouter les besoins à la préparation'}
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => openDraft(preview.draftRevision)}
            >
              Voir la préparation de commande
            </Button>
          )}
        </div>
      )}
      {saved && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="status">
            {saved.added === 1 ? '1 besoin ajouté.' : `${saved.added} besoins ajoutés.`}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => openDraft(saved.revision)}
          >
            Voir la préparation de commande
          </Button>
        </div>
      )}
    </section>
  )
}
