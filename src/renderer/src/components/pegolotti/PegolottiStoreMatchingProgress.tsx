import { ChevronRight, Loader2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { PegolottiStoreReviewProgress } from '../../../../shared/pegolotti-store-review'
import { subscribeToProductReviewActivity } from './world/product-review-activity-feed'
import { readablePegolottiEvidenceText } from './pegolotti-proposal-evidence'
import { PegolottiStoreReplacementRules } from './PegolottiStoreReplacementRules'
import { PegolottiStoreProbableDuplicates } from './PegolottiStoreProbableDuplicates'
import { PegolottiStoreCatalogueScope } from './PegolottiStoreCatalogueScope'
import { PegolottiStoreLegacyMerges } from './PegolottiStoreLegacyMerges'

export function PegolottiStoreMatchingProgress({
  profileId,
  onChanged,
  onOpenArticle
}: {
  profileId: string
  onChanged: () => void
  onOpenArticle: (articleId: string, trigger: HTMLButtonElement) => void
}) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [progress, setProgress] = useState<PegolottiStoreReviewProgress | null>(null)
  const [importsPending, setImportsPending] = useState(0)
  const previous = useRef<string | null>(null)
  useEffect(
    () =>
      subscribeToProductReviewActivity(profileId, (feed) => {
        const next = feed?.generalReview ?? null
        setProgress(next)
        const imports = feed?.orderCases?.storeProductsToResolve ?? 0
        setImportsPending(imports)
        const revision = JSON.stringify([
          next?.revision,
          next?.completed,
          next?.local?.unresolved,
          next?.local?.completed,
          next?.local?.pending,
          imports
        ])
        if (previous.current !== revision) {
          previous.current = revision
          onChanged()
        }
      }),
    [profileId, onChanged]
  )
  const ownerChoices = (
    <>
      <PegolottiStoreReplacementRules profileId={profileId} />
      <PegolottiStoreCatalogueScope profileId={profileId} />
      <PegolottiStoreLegacyMerges profileId={profileId} onOpenArticle={onOpenArticle} />
    </>
  )
  if (!progress?.total && !progress?.local?.total && !importsPending) {
    return ownerChoices
  }
  const statuses = {
    pending: t('pegolotti.products.matchPending', 'Pending'),
    reviewed: t('pegolotti.products.matchSettled', 'Settled'),
    'no-match': t('pegolotti.products.matchNone', 'No match found'),
    'needs-review': t('pegolotti.products.matchWaitingForYou', 'Waiting for you'),
    'not-compared': t('pegolotti.products.matchNotCompared', 'No supplier catalogue to compare')
  }
  const outcomes = progress?.outcomes
  const active = progress?.items.find((item) => item.articleId === progress?.activeArticleId)
  const retries =
    progress?.items.flatMap((item) =>
      item.status === 'pending' && item.articleId !== active?.articleId && item.retryAt !== null
        ? [item.retryAt]
        : []
    ) ?? []
  return (
    <>
      {ownerChoices}
      <section className="space-y-2 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">
            {t('pegolotti.products.matchAutomatic', 'Automatic product matching')}
          </h3>
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            {(Boolean(progress?.pending || progress?.local?.pending) || importsPending > 0) && (
              <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            )}
            {t(
              'pegolotti.products.matchOutcomes',
              '{{settled}} settled · {{noMatch}} without a match · {{waiting}} waiting for you',
              {
                settled: outcomes?.settled ?? 0,
                noMatch: outcomes?.noMatch ?? 0,
                waiting: outcomes?.waitingForYou ?? 0
              }
            )}
          </p>
        </div>
        {(Boolean(progress?.pending) || Boolean(outcomes?.notCompared)) && (
          <p className="text-sm text-muted-foreground">
            {progress?.pending
              ? t('pegolotti.products.matchToReview', '{{count}} items still to review.', {
                  count: progress.pending
                })
              : null}
            {progress?.pending && outcomes?.notCompared ? ' ' : null}
            {outcomes?.notCompared
              ? t(
                  'pegolotti.products.matchNotComparedCount',
                  '{{count}} items have no supplier catalogue to compare against.',
                  { count: outcomes.notCompared }
                )
              : null}
          </p>
        )}
        {progress?.local && progress.local.total > 0 && (
          <p role="status" className="text-sm text-muted-foreground">
            {t(
              'pegolotti.products.matchLocalCount',
              '{{done}} / {{total}} existing item comparisons checked',
              {
                done: progress.local.completed,
                total: progress.local.total
              }
            )}
            {progress.local.unresolved > 0 && (
              <>
                {' '}
                ·{' '}
                {t(
                  'pegolotti.products.matchLocalUnresolved',
                  '{{count}} comparisons need evidence',
                  {
                    count: progress.local.unresolved
                  }
                )}
              </>
            )}
          </p>
        )}
        <PegolottiStoreProbableDuplicates
          duplicates={progress?.local?.probableDuplicates ?? []}
          total={progress?.local?.unresolved ?? 0}
          onOpenArticle={onOpenArticle}
        />
        {importsPending > 0 && (
          <p role="status" className="text-sm text-muted-foreground">
            {t(
              'pegolotti.products.matchImportsPending',
              '{{count}} purchases are being matched before creating new items.',
              { count: importsPending }
            )}
          </p>
        )}
        {active && (
          <p className="text-sm text-muted-foreground">
            {progress?.phase === 'local-duplicates'
              ? t('pegolotti.products.matchLocalCurrent', 'Checking duplicates for {{name}}', {
                  name: active.name
                })
              : t('pegolotti.products.matchCurrent', 'Reviewing {{name}}', { name: active.name })}
          </p>
        )}
        {progress?.aiUsageLimit && (
          <p role="status" className="text-sm text-muted-foreground">
            {progress.aiUsageLimit.resetsAt === null
              ? t(
                  'pegolotti.products.matchQuotaPaused',
                  'Paused: the AI usage limit is reached. Matching resumes automatically when quota is back.'
                )
              : t(
                  'pegolotti.products.matchQuotaPausedUntil',
                  'Paused: AI usage limit reached until {{time}}. Matching resumes automatically.',
                  { time: new Date(progress.aiUsageLimit.resetsAt).toLocaleTimeString(locale) }
                )}
          </p>
        )}
        {!progress?.aiUsageLimit && retries.length > 0 && (
          <p className="text-sm text-muted-foreground">
            {t('pegolotti.products.matchRetry', 'Automatic retry scheduled for {{count}} items.', {
              count: retries.length
            })}{' '}
            {new Date(Math.min(...retries)).toLocaleTimeString(locale)}
          </p>
        )}
        <Collapsible className="group">
          <CollapsibleTrigger variant="summary" className="justify-start">
            <ChevronRight aria-hidden="true" className="size-4 group-data-[state=open]:rotate-90" />
            {t('pegolotti.products.matchDetails', 'View progress by item')}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul className="max-h-72 divide-y overflow-y-auto scrollbar-sleek">
              {progress?.items.map((item) => (
                <li key={item.articleId} className="space-y-1 py-2 text-sm">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span>{item.name}</span>
                    <span className="text-muted-foreground">
                      {item.articleId === progress?.activeArticleId
                        ? t('pegolotti.products.matchWorking', 'In progress')
                        : statuses[item.status]}
                    </span>
                  </div>
                  {item.status === 'pending' && item.lastError ? (
                    <p className="text-xs text-muted-foreground">
                      {item.retryAt
                        ? t(
                            'pegolotti.products.matchRetryAt',
                            'Review interrupted; it restarts automatically at {{time}}.',
                            { time: new Date(item.retryAt).toLocaleTimeString(locale) }
                          )
                        : t(
                            'pegolotti.products.matchRetrySoon',
                            'Review interrupted; it restarts automatically.'
                          )}
                    </p>
                  ) : (
                    item.summary && (
                      <p className="line-clamp-2 text-xs text-muted-foreground">
                        {readablePegolottiEvidenceText(item.summary)}
                      </p>
                    )
                  )}
                </li>
              ))}
            </ul>
          </CollapsibleContent>
        </Collapsible>
      </section>
    </>
  )
}
