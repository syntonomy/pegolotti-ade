import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  pegolottiRecipeStoreUnit,
  type PegolottiRecipeArchiveApi,
  type PegolottiRecipeArchiveDetail as Detail,
  type PegolottiRecipeArchiveIngredient,
  type PegolottiRecipeArchiveProvenance,
  type PegolottiRecipeArchiveSource,
  type PegolottiRecipeArchiveUnit,
  type PegolottiRecipeStoreLink
} from '../../../../shared/pegolotti-recipe-archive'
import type { PegolottiRecipePreparationFocus } from '../../../../shared/pegolotti-recipe-chat'
import { formatPegolottiDate, formatPegolottiStockQuantity } from './pegolotti-format'
import { PegolottiBasketNeedPicker } from './PegolottiBasketNeedPicker'
import { PegolottiRecipeIssues, PegolottiRecipePreparation } from './PegolottiRecipePreparation'
import { PegolottiRecipeValueEdit, type RecipeValue } from './PegolottiRecipeValueEdit'
import { useTranslate } from '@/i18n/use-translate'

const quantityStatus = {
  observed: 'Quantité relevée',
  proposed: 'Quantité proposée',
  confirmed: 'Quantité confirmée',
  calculated: 'Quantité calculée'
}
const unitLabels: Record<PegolottiRecipeArchiveUnit, string> = {
  kg: 'kg',
  g: 'g',
  l: 'L',
  ml: 'mL',
  piece: 'pièce(s)',
  unknown: 'unité non précisée'
}

function quantity(value: number, unit: PegolottiRecipeArchiveUnit): string {
  return `${formatPegolottiStockQuantity(value)} ${unitLabels[unit]}`
}

function sourceDate(value: string | null): string | null {
  return value && Number.isFinite(Date.parse(value)) ? formatPegolottiDate(value) : null
}

function QuantitySources({
  evidence,
  sources
}: {
  evidence?: PegolottiRecipeArchiveProvenance[string]
  sources: ReadonlyMap<string, PegolottiRecipeArchiveSource>
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!evidence) {
    return null
  }
  const date = sourceDate(evidence.updatedAt)
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      <p>
        {quantityStatus[evidence.status]}
        {date && ` · ${date}`}
      </p>
      {evidence.sources.map((source, index) => (
        <p key={`${source.sourceId}:${index}`} className="wrap-anywhere">
          {sources.get(source.sourceId)?.name ??
            t('pegolotti.menu.4762e1bb04d8', 'Source unavailable')}
          {source.page &&
            t('pegolotti.menu.77007f93f03c', ' · Page {{value0}}', {
              value0: source.page
            })}
          {source.quote && ` · « ${source.quote} »`}
        </p>
      ))}
    </div>
  )
}

export function PegolottiRecipeDetail({
  detail: initialDetail,
  profileId,
  api,
  initialPreparation
}: {
  detail: Extract<Detail, { status: 'historical' }>
  profileId: string
  api: PegolottiRecipeArchiveApi
  initialPreparation?: PegolottiRecipePreparationFocus
}): React.JSX.Element {
  const t = useTranslate()
  const [detail, setDetail] = useState(initialDetail)
  const [links, setLinks] = useState(detail.storeLinks ?? [])
  const [binding, setBinding] = useState<string>()
  const [editing, setEditing] = useState(false)
  const [confirmationFailed, setConfirmationFailed] = useState(false)
  const [failedBinding, setFailedBinding] = useState<string>()
  const sources = new Map(detail.sources.map((source) => [source.id, source]))
  const byNeed = new Map(links.map((link) => [link.ingredientNeedId, link]))
  const restaurantStore = window.api?.pegolotti?.restaurantStore
  const canPrepare = detail.kind === 'recipe' && detail.recipeStatus === 'confirmed'

  async function save(change: RecipeValue | { kind: 'confirm' }): Promise<boolean> {
    setEditing(true)
    setConfirmationFailed(false)
    return finishPegolottiAction(
      async () => {
        try {
          const updated = await api.saveEdit({
            profileId,
            target: detail.target,
            expectedRevision: detail.editRevision ?? 0,
            ...change
          })
          if (updated.status === 'historical') {
            setDetail(updated)
            setLinks(updated.storeLinks ?? [])
            return true
          }
        } catch {
          const latest = await api.detail({ profileId, ...detail.target }).catch(() => null)
          if (latest?.status === 'historical' && latest.editRevision !== detail.editRevision) {
            setDetail(latest)
            setLinks(latest.storeLinks ?? [])
          }
        }
        return false
      },
      () => {
        setEditing(false)
      }
    )
  }

  async function bind(
    ingredient: PegolottiRecipeArchiveIngredient,
    productId: string,
    current?: PegolottiRecipeStoreLink
  ): Promise<void> {
    setBinding(ingredient.id)
    setFailedBinding(undefined)
    await finishPegolottiAction(
      async () => {
        try {
          setLinks(
            await api.bindIngredient({
              profileId,
              target: detail.target,
              ingredientId: ingredient.id,
              productId,
              expectedLinkProof: current?.proofDigest ?? null
            })
          )
        } catch {
          setFailedBinding(ingredient.id)
        }
      },
      () => {
        setBinding(undefined)
      }
    )
  }

  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="wrap-anywhere">{detail.name}</CardTitle>
          <Badge variant="outline">
            {detail.localConfirmationAt
              ? t('pegolotti.menu.1c8f47dba5e8', 'Confirmed in Pegolotti')
              : detail.recipeStatus === 'confirmed'
                ? t('pegolotti.menu.d78ecc6474ae', 'Confirmed')
                : t('pegolotti.menu.35572dbe6dd9', 'Draft')}
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          {detail.kind === 'preparation'
            ? t('pegolotti.menu.4cfc084fdc7f', 'Order preparation')
            : t('pegolotti.menu.220c3250d467', 'Recipe sheet')}
          {detail.origin === 'local' && t('pegolotti.menu.977be3a2d810', ' · Created here')}
          {' · '}
          {detail.declaredPortions === null
            ? t('pegolotti.menu.62876ade0c2a', 'Portions unspecified')
            : t('pegolotti.menu.9bb49b45d1f8', '{{value0}} portions', {
                value0: formatPegolottiStockQuantity(detail.declaredPortions)
              })}
          {detail.outputQuantity !== null &&
            t('pegolotti.menu.bae380aff86e', ' · Yield {{value0}}', {
              value0: quantity(detail.outputQuantity, detail.outputUnit)
            })}
        </p>
        {detail.localConfirmationAt && (
          <p className="text-xs text-muted-foreground">
            {t('pegolotti.menu.d2f7830c2e33', 'Confirmation on')}{' '}
            {formatPegolottiDate(detail.localConfirmationAt)}
          </p>
        )}
        {detail.kind === 'recipe' && (
          <div>
            <PegolottiRecipeValueEdit
              value={detail.declaredPortions}
              disabled={editing || Boolean(binding)}
              onSave={save}
            />
          </div>
        )}
        {detail.description && <p className="whitespace-pre-wrap text-sm">{detail.description}</p>}
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        <section className="space-y-2">
          <h2 className="font-semibold">{t('pegolotti.menu.256052f0b92a', 'Ingredients')}</h2>
          {detail.ingredients.length === 0 ? (
            <p className="text-muted-foreground">
              {t('pegolotti.menu.5325694394d1', 'No ingredients provided.')}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {detail.ingredients.map((line) => {
                const unit = pegolottiRecipeStoreUnit(line.unit)
                const link = line.needId ? byNeed.get(line.needId) : undefined
                return (
                  <li key={line.id} className="space-y-1 py-2 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <p className="font-medium">
                        {line.referenceName ??
                          t('pegolotti.menu.811db896c16f', 'Ingredient without a reference')}
                      </p>
                      <p className="tabular-nums">
                        {line.quantity === null
                          ? t('pegolotti.menu.ec64b14a72a9', 'Missing quantity')
                          : quantity(line.quantity, line.unit)}
                      </p>
                    </div>
                    {(line.optional || line.lossPercent > 0) && (
                      <p className="text-xs text-muted-foreground">
                        {[
                          line.optional ? 'Facultatif' : '',
                          line.lossPercent > 0
                            ? `Pertes ${formatPegolottiStockQuantity(line.lossPercent)} %`
                            : ''
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                    {line.quantitySuggestion && (
                      <p className="text-xs text-muted-foreground">
                        {t('pegolotti.menu.98c346b8b179', 'Quantity to verify ·')}{' '}
                        {line.quantitySuggestion.reason}
                      </p>
                    )}
                    <QuantitySources evidence={line.provenance.quantity} sources={sources} />
                    {line.provenance.archiveQuantity && (
                      <QuantitySources
                        evidence={line.provenance.archiveQuantity}
                        sources={sources}
                      />
                    )}
                    {detail.kind === 'recipe' && (
                      <PegolottiRecipeValueEdit
                        value={line.quantity}
                        ingredient={{ id: line.id, name: line.referenceName, unit: line.unit }}
                        disabled={editing || Boolean(binding)}
                        onSave={save}
                      />
                    )}
                    {canPrepare &&
                      restaurantStore &&
                      line.needFingerprint &&
                      unit &&
                      !line.optional && (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <p className="text-muted-foreground">
                            {link
                              ? t('pegolotti.menu.f7bee0a71ecd', 'My Store · {{value0}}', {
                                  value0: link.productName
                                })
                              : t('pegolotti.menu.52f48092e3f4', 'Store item to match')}
                          </p>
                          <PegolottiBasketNeedPicker
                            label={
                              link
                                ? t('pegolotti.menu.a04e99f67a80', 'Edit association')
                                : t('pegolotti.menu.bf6f721cb842', 'Match an item')
                            }
                            needs={[]}
                            listProducts={async (query) =>
                              (await restaurantStore.listProducts(query)).filter(
                                (product) => product.unit === unit
                              )
                            }
                            disabled={editing || Boolean(binding)}
                            onSelect={(product) => void bind(line, product.id, link)}
                          />
                        </div>
                      )}
                    {failedBinding === line.id && (
                      <p role="alert">
                        {t(
                          'pegolotti.menu.982fa55f5240',
                          'The association changed or is unavailable. Review the sheet.'
                        )}
                      </p>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </section>
        {canPrepare && (
          <PegolottiRecipePreparation
            key={[detail.editRevision ?? 0, ...links.map(({ proofDigest }) => proofDigest)].join(
              ':'
            )}
            detail={detail}
            initialPreparation={initialPreparation}
            profileId={profileId}
            api={api}
          />
        )}
        {detail.confirmationIssues && (
          <section
            className="space-y-2 border-t border-border pt-3"
            aria-label={t('pegolotti.menu.fb657002d1b5', 'Sheet confirmation')}
          >
            {detail.confirmationIssues.length === 0 ? (
              <Button
                type="button"
                size="sm"
                disabled={editing || Boolean(binding)}
                onClick={async () => {
                  setConfirmationFailed(!(await save({ kind: 'confirm' })))
                }}
              >
                {t('pegolotti.menu.fd85e2cc8729', 'Confirm sheet')}
              </Button>
            ) : (
              <PegolottiRecipeIssues issues={detail.confirmationIssues} detail={detail} />
            )}
            {confirmationFailed && (
              <p role="alert">
                {t(
                  'pegolotti.menu.8fd56964c9d9',
                  'The sheet changed or is unavailable. Review its quantities before confirming.'
                )}
              </p>
            )}
          </section>
        )}
        {detail.instructions.length > 0 && (
          <section className="space-y-2">
            <h2 className="font-semibold">
              {t('pegolotti.menu.4cfc084fdc7f', 'Order preparation')}
            </h2>
            <ol className="list-decimal space-y-1 pl-5">
              {detail.instructions.map((step, index) => (
                <li key={index} className="whitespace-pre-wrap">
                  {step}
                </li>
              ))}
            </ol>
          </section>
        )}
        {(detail.sources.length > 0 || detail.missingSourceIds.length > 0) && (
          <section className="space-y-2">
            <h2 className="font-semibold">{t('pegolotti.menu.57b1b05df525', 'Sources')}</h2>
            <ul className="space-y-1 text-muted-foreground">
              {detail.sources.map((source) => (
                <li key={source.id} className="wrap-anywhere">
                  {source.name}
                  {source.localImport
                    ? ` · ${source.localImport.format.toUpperCase()} · ${source.localImport.pages} ${source.localImport.pages === 1 ? 'page' : 'pages'}`
                    : source.hasAttachmentReference &&
                      t('pegolotti.menu.6b5f6647fba3', ' · Referenced document')}
                </li>
              ))}
            </ul>
            {detail.missingSourceIds.length > 0 && (
              <p className="text-muted-foreground">
                {t('pegolotti.menu.3af25e27c30b', 'Some sources are missing.')}
              </p>
            )}
          </section>
        )}
      </CardContent>
    </Card>
  )
}
