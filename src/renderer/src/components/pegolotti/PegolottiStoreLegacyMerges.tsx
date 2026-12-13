import { ChevronRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiStoreLegacyMerge } from '../../../../shared/pegolotti-restaurant-store'

function isActiveProfile(profileId: string): boolean {
  const state = useAppStore.getState()
  return state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
}

/** Merges made before the journal: flagged for the owner, never changed automatically. */
export function PegolottiStoreLegacyMerges({
  profileId,
  onOpenArticle
}: {
  profileId: string
  onOpenArticle: (articleId: string, trigger: HTMLButtonElement) => void
}) {
  const t = useTranslate()
  const api = window.api?.pegolotti?.restaurantStore
  const [merges, setMerges] = useState<PegolottiStoreLegacyMerge[]>([])
  const [keeping, setKeeping] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const load = api?.legacyMerges
    if (!load) {
      return
    }
    let active = true
    void load().then(
      (result) => {
        if (active && isActiveProfile(profileId)) {
          setMerges(result)
        }
      },
      () => undefined
    )
    return () => {
      active = false
    }
  }, [api, profileId])

  const keep = api?.keepLegacyMerge
  if (!merges.length || !keep) {
    return null
  }
  return (
    <section className="rounded-lg border border-border bg-card px-4 py-3">
      <Collapsible className="group/legacy-merges">
        <CollapsibleTrigger variant="summary" className="justify-start">
          <ChevronRight
            aria-hidden="true"
            className="size-4 group-data-[state=open]/legacy-merges:rotate-90"
          />
          {t('pegolotti.legacyMerges.title', 'Old merges to check ({{count}})', {
            count: merges.length
          })}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              {t(
                'pegolotti.legacyMerges.description',
                'These items were merged before merges were recorded, so they cannot be separated automatically. Keep the merge if it is the same product; otherwise open the item and withdraw the reference that does not belong.'
              )}
            </p>
            {failed && (
              <p role="alert" className="text-sm text-destructive">
                {t('pegolotti.legacyMerges.failed', 'This check could not be saved.')}
              </p>
            )}
            <ul className="max-h-72 divide-y overflow-y-auto scrollbar-sleek">
              {merges.map((merge) => (
                <li
                  key={merge.sourceId}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                >
                  <span className="min-w-0">
                    {t('pegolotti.legacyMerges.entry', '{{source}} merged into', {
                      source: merge.sourceName
                    })}{' '}
                    <Button
                      variant="link"
                      size="inline"
                      onClick={(event) => onOpenArticle(merge.keeperId, event.currentTarget)}
                    >
                      {merge.keeperName}
                    </Button>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={keeping !== null}
                    onClick={async () => {
                      if (keeping !== null || !isActiveProfile(profileId)) {
                        return
                      }
                      setKeeping(merge.sourceId)
                      setFailed(false)
                      await finishPegolottiAction(
                        async () => {
                          try {
                            const remaining = await keep(merge.sourceId)
                            if (isActiveProfile(profileId)) {
                              setMerges(remaining)
                            }
                          } catch {
                            if (isActiveProfile(profileId)) {
                              setFailed(true)
                            }
                          }
                        },
                        () => setKeeping(null)
                      )
                    }}
                  >
                    {t('pegolotti.legacyMerges.keep', 'Keep this merge')}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </section>
  )
}
