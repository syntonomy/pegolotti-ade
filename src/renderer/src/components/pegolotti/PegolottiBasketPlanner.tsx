import { useEffect, useState, type FormEvent } from 'react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import type {
  PegolottiBasketInput,
  PegolottiBasketResult
} from '../../../../shared/pegolotti-basket'
import type { PegolottiBasketDraftState } from '../../../../shared/pegolotti-basket-carts'
import type {
  PegolottiBasketDraftRequest,
  PegolottiBasketReferenceSelection
} from '../../../../shared/pegolotti-basket-draft-edit'
import type {
  PegolottiBasketReceiptRead,
  PegolottiBasketReceiptTarget
} from '../../../../shared/pegolotti-basket-receipt'
import type { PegolottiStoreProduct } from '../../../../shared/pegolotti-restaurant-store'
import { PegolottiBasketQuote } from './PegolottiBasketQuote'
import {
  PegolottiBasketDispatchPanel,
  PegolottiBasketLoadNotice,
  PegolottiBasketPreparationHeader
} from './PegolottiBasketDispatchPanel'
import { PegolottiBasketTreasuryProof } from './PegolottiBasketTreasuryProof'
import { PegolottiBasketPlannerFooter } from './PegolottiBasketPlannerFooter'
import { PegolottiBasketNeedPicker } from './PegolottiBasketNeedPicker'
import { PegolottiBasketNeedRow, type BasketNeedDraft } from './PegolottiBasketNeedRow'
import { PegolottiAgentButton } from './PegolottiAgentButton'
import { PegolottiPage, PegolottiPageContent } from './PegolottiPageHeader'
import { PegolottiBasketIssueList, basketIssuesForProduct } from './PegolottiBasketIssues'
import { restaurantUnitLabels } from './PegolottiStoreSelect'
import {
  presentBasketNeed,
  readBasketPlannerDraft,
  saveBasketNeed
} from './pegolotti-basket-planner-draft'

type BasketApi = NonNullable<Window['api']['pegolotti']>
type BasketPlannerProps = {
  profileId: string | null
  receiptTarget?: PegolottiBasketReceiptTarget
  draftChange?: PegolottiBasketDraftRequest
  onOpenChat?: () => void
  onBackToStore?: () => void
}

export function PegolottiBasketPlanner({ profileId, ...props }: BasketPlannerProps) {
  const api = window.api?.pegolotti
  if (!profileId || !api?.basketDraft || !api.saveBasketDraft || !api.calculateBasket) {
    return null
  }
  return <BasketForm {...props} api={api} profileId={profileId} />
}

function BasketForm({
  api,
  profileId,
  receiptTarget,
  draftChange: draftRequest,
  onOpenChat,
  onBackToStore
}: BasketPlannerProps & { api: BasketApi; profileId: string }) {
  const draftChange = draftRequest?.kind === 'basket-draft-open' ? undefined : draftRequest
  const [needs, setNeeds] = useState<BasketNeedDraft[]>([])
  const [revision, setRevision] = useState('')
  const [dirty, setDirty] = useState(false)
  const [proposal, setProposal] = useState<'review' | 'obsolete'>()
  const [referenceSelection, setReferenceSelection] = useState<PegolottiBasketReferenceSelection>()
  const [saveState, setSaveState] = useState<'saving' | 'saved' | 'failed'>()
  const [result, setResult] = useState<PegolottiBasketResult | null>(null)
  const [resume, setResume] = useState<PegolottiBasketDraftState['cartResume']>()
  const [receipt, setReceipt] = useState<PegolottiBasketReceiptRead>()
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [filling, setFilling] = useState(false)
  const [failed, setFailed] = useState(false)
  const [selectedProducts, setSelectedProducts] = useState<PegolottiStoreProduct[]>([])
  const [reload, setReload] = useState(0)
  const [remoteChange, setRemoteChange] = useState(false)
  const working = busy || filling || saveState === 'saving'
  const prepareAgent = api.preparePurchasingAssistant

  useEffect(() => {
    let active = true
    void readBasketPlannerDraft(api, profileId, receiptTarget, draftChange)
      .then((draft) => {
        if (active) {
          setSelectedProducts(draft.selectedProducts)
          setNeeds(draft.needs)
          setRevision(draft.revision)
          setDirty(draft.accepted)
          setProposal(draftChange ? (draft.accepted ? 'review' : 'obsolete') : undefined)
          setReferenceSelection(draft.reference)
          setResume(draft.resume)
          setReceipt(draft.receipt)
          setResult(draft.result)
          setReady(true)
          setFailed(false)
          setRemoteChange(false)
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true)
        }
      })
    return () => {
      active = false
    }
  }, [api, profileId, receiptTarget, draftChange, reload])

  useEffect(
    () =>
      api.onBasketDraftChange?.((id) => {
        if (id !== profileId || working) {
          return
        }
        if (dirty || receiptTarget || draftChange) {
          setRemoteChange(true)
        } else {
          setReload((value) => value + 1)
        }
      }),
    [api, dirty, draftChange, profileId, receiptTarget, working]
  )

  function edit(): void {
    setDirty(true)
    setSaveState(undefined)
    setResult(null)
  }

  function update(productId: string, patch: Partial<BasketNeedDraft>): void {
    setNeeds((current) =>
      current.map((need) => (need.productId === productId ? { ...need, ...patch } : need))
    )
    edit()
  }

  async function persist(): Promise<{ draft: PegolottiBasketInput; revision: string }> {
    const releasedReferences = needs
      .filter((need) => need.releaseReference)
      .map((need) => need.productId)
    const saved = await api.saveBasketDraft({
      profileId,
      expectedRevision: revision,
      ...(releasedReferences.length > 0 && { releasedReferences }),
      ...(referenceSelection && { referenceSelection }),
      needs: needs.map(saveBasketNeed)
    })
    setRevision(saved.revision)
    setNeeds(saved.draft.needs.map(presentBasketNeed))
    if (referenceSelection) {
      setReferenceSelection(undefined)
    }
    setDirty(false)
    setProposal(undefined)
    setRemoteChange(false)
    return saved
  }

  async function save(): Promise<boolean> {
    setSaveState('saving')
    try {
      await persist()
      setSaveState('saved')
      return true
    } catch {
      setSaveState('failed')
      return false
    }
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (working || proposal === 'review') {
      return
    }
    setBusy(true)
    setFailed(false)
    setReceipt(undefined)
    setResult(null)
    setSaveState(undefined)
    try {
      const saved = await persist()
      setResult(
        await api.calculateBasket(saved.draft, { profileId, expectedRevision: saved.revision })
      )
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  const quote = result && 'suppliers' in result ? result : null
  const projection = result?.treasuryProjection
  const restored = resume && resume.result === quote ? resume : undefined
  const openAgent = async () => {
    if (dirty && proposal !== 'review') {
      await persist()
    }
    return prepareAgent()
  }
  const askAboutResult =
    prepareAgent && onOpenChat && (failed || (result && !('suppliers' in result))) ? (
      <PegolottiAgentButton
        name="Expliquer avec l’Agent Achats"
        onOpened={onOpenChat}
        prepare={prepareAgent}
        draft={{
          text: 'Peux-tu m’expliquer ce qui bloque ma préparation et m’aider à le résoudre ?',
          context: [
            'Lis le brouillon enregistré avec lire_preparation_commande. Explique les points à résoudre en français et propose les actions adaptées.',
            result?.engine?.issues?.length &&
              `Diagnostic de la révision ${revision} : ${JSON.stringify(result.engine.issues.slice(0, 12))}`
          ]
            .filter(Boolean)
            .join('\n')
            .slice(0, 8_000)
        }}
      />
    ) : undefined

  return (
    <PegolottiPage className="@container/basket flex flex-col overflow-hidden">
      <PegolottiBasketPreparationHeader
        working={working}
        prepareAgent={prepareAgent && openAgent}
        onOpenChat={onOpenChat}
        onBack={
          onBackToStore &&
          (() => {
            if (!dirty || proposal === 'review') {
              onBackToStore()
              return
            }
            void save().then((saved) => saved && onBackToStore())
          })
        }
      />
      {!ready ? (
        <PegolottiBasketLoadNotice
          failed={failed}
          onRetry={() => setReload((value) => value + 1)}
        />
      ) : (
        <form
          onSubmit={(event) => void submit(event)}
          aria-busy={working}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto">
            <PegolottiPageContent className="space-y-4">
              {remoteChange && (
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-card px-4 py-2 text-sm">
                  <p role="status">Les quantités enregistrées ont changé ailleurs.</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setReload((value) => value + 1)}
                  >
                    {dirty ? 'Reprendre les quantités enregistrées' : 'Relire le brouillon'}
                  </Button>
                </div>
              )}
              {proposal && draftChange && (
                <p role="status" className="border-b border-border px-5 py-3 text-sm">
                  {proposal === 'obsolete'
                    ? 'Cette proposition ne correspond plus au brouillon. Voici la préparation actuelle.'
                    : draftChange.kind === 'basket-draft-reference'
                      ? draftChange.dispatchRevision
                        ? 'Vérifie la quantité et le plafond, puis enregistre pour limiter le calcul de cet article à cette référence.'
                        : 'Vérifie la quantité et le plafond avant d’enregistrer la référence choisie.'
                      : `${draftChange.productName} · ${draftChange.previousQuantity.toLocaleString('fr-FR')} → ${draftChange.quantity.toLocaleString('fr-FR')} ${restaurantUnitLabels[draftChange.unit]}. Vérifie la quantité et le plafond avant d’enregistrer.`}
                </p>
              )}
              <div className="grid items-start gap-4 @4xl/basket:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
                <fieldset
                  disabled={working}
                  className="min-w-0 rounded-xl border border-border bg-card"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
                    <h2 className="text-base font-semibold">Articles à commander</h2>
                    <PegolottiBasketNeedPicker
                      key={String(working)}
                      needs={needs}
                      listProducts={api.restaurantStore.listProducts}
                      disabled={working || Boolean(referenceSelection)}
                      onSelect={(product) => {
                        setSelectedProducts((current) => [...current, product])
                        setNeeds((current) => [
                          ...current,
                          {
                            productId: product.id,
                            quantity: '1',
                            maximum: '1',
                            acceptAlternatives: false
                          }
                        ])
                        edit()
                      }}
                    />
                  </div>
                  {needs.length ? (
                    <ul className="divide-y divide-border">
                      {needs.map((need) => (
                        <PegolottiBasketNeedRow
                          key={need.productId}
                          product={selectedProducts.find(({ id }) => id === need.productId)}
                          need={need}
                          issue={
                            <PegolottiBasketIssueList
                              issues={basketIssuesForProduct(result, need.productId)}
                              profileId={profileId}
                            />
                          }
                          editingDisabled={Boolean(
                            referenceSelection && referenceSelection.productId !== need.productId
                          )}
                          reviewingReference={Boolean(referenceSelection)}
                          onUpdate={(patch) => update(need.productId, patch)}
                          onRemove={() => {
                            setNeeds((current) =>
                              current.filter(({ productId }) => productId !== need.productId)
                            )
                            edit()
                          }}
                        />
                      ))}
                    </ul>
                  ) : (
                    <p className="p-4 text-sm text-muted-foreground">
                      Sélectionne les articles dans ton magasin.
                    </p>
                  )}
                </fieldset>
                <section aria-labelledby="pegolotti-basket-dispatch" className="min-w-0 space-y-3">
                  <PegolottiBasketDispatchPanel
                    receipt={receipt}
                    result={result}
                    calculating={busy}
                    saved={saveState === 'saved'}
                    assistant={askAboutResult}
                    error={
                      failed
                        ? 'Le calcul a échoué. Tu peux réessayer ou ouvrir l’Agent Achats.'
                        : saveState === 'failed'
                          ? referenceSelection
                            ? 'Reprends la comparaison pour vérifier la référence et son conditionnement.'
                            : 'Les modifications n’ont pas été enregistrées. Relis le brouillon.'
                          : undefined
                    }
                  >
                    {result && (
                      <PegolottiBasketQuote
                        result={result}
                        products={selectedProducts}
                        profileId={working || dirty ? undefined : profileId}
                        compactIssues
                        onChooseReference={
                          !receipt && !dirty && !working && result.engine?.source === 'current'
                            ? (selection) =>
                                requestPegolottiNavigation({
                                  destination: 'preparation',
                                  basketDraftChange: {
                                    ...selection,
                                    profileId,
                                    dispatchRevision: revision
                                  }
                                })
                            : undefined
                        }
                      />
                    )}
                  </PegolottiBasketDispatchPanel>
                  <PegolottiBasketTreasuryProof
                    target={receipt ? receiptTarget : undefined}
                    projection={projection?.status === 'not-applied' ? undefined : projection}
                    onAgentOpened={onOpenChat}
                    allowBudgetNavigation={!working && !dirty}
                  />
                </section>
              </div>
            </PegolottiPageContent>
          </div>
          <PegolottiBasketPlannerFooter
            key={quote?.cartPlanId ?? 'no-cart-plan'}
            result={quote}
            profileId={profileId}
            initialApplication={restored?.application ?? null}
            expired={Boolean(restored && !restored.result.cartPlanId)}
            preview={api.previewBasketCarts}
            apply={api.applyBasketCarts}
            checkoutApi={api}
            onBusyChange={setFilling}
            working={working}
            dirty={dirty}
            saving={saveState === 'saving'}
            calculating={busy}
            reviewingProposal={proposal === 'review'}
            hasNeeds={needs.length > 0}
            onSave={() => void save()}
            className="max-h-[min(55dvh,34rem)] shrink-0 overflow-y-auto"
          />
        </form>
      )}
    </PegolottiPage>
  )
}
