import { PegolottiRecipeIssues, CostEstimate, storeQuantity } from './PegolottiRecipeCostEstimate'
import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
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
  PegolottiRecipeDraftPreview
} from '../../../../shared/pegolotti-recipe-archive'

import type { PegolottiRecipePreparationFocus } from '../../../../shared/pegolotti-recipe-chat'

import { useTranslate } from '@/i18n/use-translate'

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
  const t = useTranslate()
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
    await finishPegolottiAction(
      async () => {
        try {
          setPreview(await api.previewNeeds(request))
        } catch {
          setFailure('preview')
        }
      },
      () => {
        setBusy(undefined)
      }
    )
  }

  async function confirm(): Promise<void> {
    if (preview?.status !== 'preview') {
      return
    }
    setBusy('save')
    setFailure(undefined)
    await finishPegolottiAction(
      async () => {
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
        }
      },
      () => {
        setBusy(undefined)
      }
    )
  }

  async function estimate(): Promise<void> {
    setBusy('cost')
    setFailure(undefined)
    setCost(undefined)
    await finishPegolottiAction(
      async () => {
        try {
          setCost(await api.estimateCost(request))
        } catch {
          setFailure('cost')
        }
      },
      () => {
        setBusy(undefined)
      }
    )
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
        {t('pegolotti.baskets.13ef7edbb660', 'Prepare purchases for this sheet')}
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
          <Label htmlFor={portionsId}>
            {t('pegolotti.baskets.cc4bb01f3994', 'Requested portions')}
          </Label>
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
          {t('pegolotti.baskets.5b1d6a7c2b70', 'Requirements preview')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={Boolean(busy) || !(request.portions > 0 && request.portions <= 100_000)}
          onClick={() => void estimate()}
        >
          {busy === 'cost'
            ? t('pegolotti.baskets.a60f3040fcc2', 'Calculating cost…')
            : t('pegolotti.baskets.11143bd5e458', 'Estimate cost excluding tax')}
        </Button>
      </form>
      {busy === 'preview' && (
        <p role="status">{t('pegolotti.baskets.36df822d9c08', 'Reading requirements…')}</p>
      )}
      {failure === 'cost' && (
        <p role="alert">
          {t(
            'pegolotti.baskets.75c80685e30d',
            'The cost is unavailable. Try again from the sheet.'
          )}
        </p>
      )}
      {cost && <CostEstimate cost={cost} detail={detail} />}
      {failure === 'preview' && (
        <p role="alert">
          {t(
            'pegolotti.baskets.70146b38ce6e',
            'The preview is unavailable. Try again from the sheet.'
          )}
        </p>
      )}
      {failure === 'save' && (
        <p role="alert">
          {t(
            'pegolotti.baskets.4c033271836e',
            'Order preparation changed or is unavailable. Reload the preview.'
          )}
        </p>
      )}
      {preview?.status === 'unavailable' && (
        <p role="alert">
          {t('pegolotti.baskets.7b90f7ca1650', 'The sheet is unavailable. Reopen it to try again.')}
        </p>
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
                {t(
                  'pegolotti.baskets.82e0458df418',
                  'The preview changed since the chat. Check the quantities below.'
                )}
              </p>
            )}
          <ul
            className="divide-y divide-border"
            aria-label={t('pegolotti.baskets.1f0e232cfc85', 'Sheet requirements')}
          >
            {preview.lines.map((line) => (
              <li key={line.productId} className="flex flex-wrap justify-between gap-1 py-2">
                <span>{line.productName}</span>
                <span className="tabular-nums">
                  {storeQuantity(line.draftQuantity, line.unit)}
                  {line.existingQuantity !== undefined && (
                    <>
                      {' '}
                      · {storeQuantity(line.existingQuantity, line.unit)}{' '}
                      {t('pegolotti.baskets.d29edfdbeb37', 'already in order preparation')}
                    </>
                  )}
                  {!line.alreadyInDraft &&
                    line.roundedUp &&
                    t('pegolotti.baskets.51f2efe45b28', ' · Rounded up')}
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
              <Label htmlFor={roundingId}>
                {t('pegolotti.baskets.3dc8a4858069', 'I accept the rounded quantities.')}
              </Label>
            </div>
          )}
          {hasAdditions ? (
            <Button
              type="button"
              size="sm"
              disabled={Boolean(busy) || (preview.requiresRoundingReview && !roundingAccepted)}
              onClick={() => void confirm()}
            >
              {busy === 'save'
                ? t('pegolotti.baskets.bec38157efe6', 'Saving…')
                : t('pegolotti.baskets.6319640eb910', 'Add requirements to order preparation')}
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => openDraft(preview.draftRevision)}
            >
              {t('pegolotti.baskets.0e9508e81604', 'View order preparation')}
            </Button>
          )}
        </div>
      )}
      {saved && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="status">
            {saved.added === 1
              ? t('pegolotti.baskets.287273b8ae06', '1 requirement added.')
              : t('pegolotti.baskets.e835905ea96d', '{{value0}} requirements added.', {
                  value0: saved.added
                })}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => openDraft(saved.revision)}
          >
            {t('pegolotti.baskets.0e9508e81604', 'View order preparation')}
          </Button>
        </div>
      )}
    </section>
  )
}

export { PegolottiRecipeIssues } from './PegolottiRecipeCostEstimate'
