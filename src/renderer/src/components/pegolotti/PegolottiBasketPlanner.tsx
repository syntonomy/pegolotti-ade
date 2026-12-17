import { PegolottiBasketNeeds } from './PegolottiBasketNeeds'
import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useEffect, useState, type FormEvent } from 'react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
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
import { PegolottiBasketPriceSource } from './PegolottiBasketPriceSource'
import { PegolottiBasketDraftNotices } from './PegolottiBasketDraftNotices'
import {
  pegolottiResultFulfillments,
  type PegolottiOrderFulfillments
} from '../../../../shared/pegolotti-basket-preferences'

import type { BasketNeedDraft } from './PegolottiBasketNeedRow'
import { PegolottiAgentButton } from './PegolottiAgentButton'
import {
  useBasketDiagnosisOnOpen,
  useBasketQuietCalculation,
  useShownBasketRevision
} from './use-basket-quiet-calculation'
import { PegolottiPage, PegolottiPageContent } from './PegolottiPageHeader'

import {
  presentBasketNeed,
  basketBlockerQuestion,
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
  const [fulfillments, setFulfillments] = useState<PegolottiOrderFulfillments>({})
  const [failed, setFailed] = useState(false)
  const [selectedProducts, setSelectedProducts] = useState<PegolottiStoreProduct[]>([])
  const [reload, setReload] = useState(0)
  const [remoteChange, setRemoteChange] = useState(false)
  const [resized, setResized] = useState(0)
  const working = busy || filling || saveState === 'saving'
  const prepareAgent = api.preparePurchasingAssistant

  const shownRevision = useShownBasketRevision(revision)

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
          // A reading of the same draft keeps what is on screen instead of emptying it.
          setResult(
            (shown) => draft.result ?? (draft.revision === shownRevision.current ? shown : null)
          )
          setFulfillments(pegolottiResultFulfillments(draft.result))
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
  }, [api, profileId, receiptTarget, draftChange, reload, shownRevision])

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

  async function calculate(): Promise<void> {
    setBusy(true)
    setFailed(false)
    setReceipt(undefined)
    setResult(null)
    setSaveState(undefined)
    await finishPegolottiAction(
      async () => {
        try {
          const saved = await persist()
          setResult(
            await api.calculateBasket(saved.draft, {
              profileId,
              expectedRevision: saved.revision,
              fulfillments
            })
          )
        } catch {
          setFailed(true)
        }
      },
      () => {
        setBusy(false)
      }
    )
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (!working && proposal !== 'review') {
      await calculate()
    }
  }

  // A settled line leaves at once; the allocation is worked out again behind the screen.
  const quiet = useBasketQuietCalculation(
    async () => {
      const saved = await persist()
      return api.calculateBasket(saved.draft, {
        profileId,
        expectedRevision: saved.revision,
        fulfillments
      })
    },
    setResult,
    () => setFailed(true)
  )
  useEffect(
    () =>
      api.onBasketDraftChange?.((id) => {
        if (id !== profileId || working || quiet.isRunning()) {
          return
        }
        if (dirty || receiptTarget || draftChange) {
          setRemoteChange(true)
        } else {
          setReload((value) => value + 1)
        }
      }),
    [api, dirty, draftChange, profileId, quiet, receiptTarget, working]
  )

  const open = ready && !failed && !result && !receipt && !draftChange && !working
  const wanted = needs.length > 0 && (!dirty || resized > 0)
  useBasketDiagnosisOnOpen(`${revision}:${reload}:${resized}`, open && wanted, calculate)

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
    onOpenChat && (failed || (result && !('suppliers' in result))) ? (
      <PegolottiAgentButton
        name="Expliquer avec l’Agent Achats"
        onOpened={onOpenChat}
        prepare={prepareAgent}
        draft={basketBlockerQuestion(revision, result)}
      />
    ) : undefined

  return (
    <PegolottiPage className="@container/basket flex flex-col overflow-hidden">
      <PegolottiBasketPreparationHeader
        working={working}
        prepareAgent={openAgent}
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
              <PegolottiBasketDraftNotices
                remoteChange={remoteChange}
                dirty={dirty}
                proposal={proposal}
                draftChange={draftChange}
                onReload={() => setReload((value) => value + 1)}
              />
              <div className="grid items-start gap-4 @4xl/basket:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
                <PegolottiBasketNeeds
                  needs={needs}
                  products={selectedProducts}
                  result={result}
                  profileId={profileId}
                  disabled={working}
                  referenceSelection={referenceSelection}
                  listProducts={api.restaurantStore.listProducts}
                  onSelect={(product, quantity = 1) => {
                    setSelectedProducts((current) => [...current, product])
                    setNeeds((current) => [
                      ...current,
                      {
                        productId: product.id,
                        quantity: String(quantity),
                        maximum: String(quantity),
                        acceptAlternatives: false
                      }
                    ])
                    edit()
                  }}
                  onUpdate={update}
                  onRemove={(removedProductId) => {
                    setNeeds((current) =>
                      current.filter(({ productId }) => productId !== removedProductId)
                    )
                    edit()
                  }}
                  onFixed={quiet.settle}
                  onResize={(productId, quantity) => {
                    update(productId, { quantity: String(quantity), maximum: String(quantity) })
                    setResized((count) => count + 1)
                  }}
                />
                <section aria-labelledby="pegolotti-basket-dispatch" className="min-w-0 space-y-3">
                  <PegolottiBasketPriceSource
                    profileId={profileId}
                    disabled={working}
                    fulfillments={fulfillments}
                    onFulfillmentsChange={(next) => {
                      setFulfillments(next)
                      setResult(null)
                    }}
                  />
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
            className="scrollbar-sleek max-h-[min(55dvh,34rem)] shrink-0 overflow-y-auto"
          />
        </form>
      )}
    </PegolottiPage>
  )
}
