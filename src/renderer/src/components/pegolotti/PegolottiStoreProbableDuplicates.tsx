import { ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiStoreProbableDuplicate } from '../../../../shared/pegolotti-store-review'
import { readablePegolottiEvidenceText } from './pegolotti-proposal-evidence'

export function PegolottiStoreProbableDuplicates({
  duplicates,
  total,
  onOpenArticle
}: {
  duplicates: PegolottiStoreProbableDuplicate[]
  total: number
  onOpenArticle: (articleId: string, trigger: HTMLButtonElement) => void
}) {
  const t = useTranslate()
  if (!duplicates.length) {
    return null
  }
  return (
    <Collapsible className="group/duplicates">
      <CollapsibleTrigger variant="summary" className="justify-start">
        <ChevronRight
          aria-hidden="true"
          className="size-4 group-data-[state=open]/duplicates:rotate-90"
        />
        {t('pegolotti.products.probableDuplicates', 'Probable duplicates to decide ({{count}})', {
          count: Math.max(total, duplicates.length)
        })}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="max-h-72 divide-y overflow-y-auto scrollbar-sleek">
          {duplicates.map(({ articles, evidence }) => (
            <li key={articles.map(({ id }) => id).join(':')} className="space-y-1 py-2 text-sm">
              <div className="flex flex-wrap items-center gap-1">
                {articles.map((article, index) => (
                  <span key={article.id} className="flex items-center gap-1">
                    {index > 0 && <span className="text-muted-foreground">·</span>}
                    <Button
                      variant="link"
                      size="inline"
                      onClick={(event) => onOpenArticle(article.id, event.currentTarget)}
                    >
                      {article.name}
                    </Button>
                  </span>
                ))}
              </div>
              <p className="line-clamp-2 text-xs text-muted-foreground">
                {readablePegolottiEvidenceText(evidence)}
              </p>
            </li>
          ))}
        </ul>
        {duplicates.length < total && (
          <p className="text-xs text-muted-foreground">
            {t('pegolotti.products.probableDuplicatesShown', 'Showing the first {{shown}}.', {
              shown: duplicates.length
            })}
          </p>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}
