import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Progress } from '@/components/ui/progress'
import { formatPegolottiDate } from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

export function supplierImportDate(value: string | number | null | undefined): string | undefined {
  if (typeof value === 'number') {
    const date = new Date(value)
    return Number.isFinite(date.getTime()) ? formatPegolottiDate(date.toISOString()) : undefined
  }
  return value && Number.isFinite(Date.parse(value)) ? formatPegolottiDate(value) : undefined
}

export function PegolottiSupplierImportRow({
  title,
  status,
  warning,
  summary,
  progress,
  observedAt,
  children
}: {
  title: string
  status?: string
  warning?: boolean
  summary?: string
  progress?: number
  observedAt?: string | number | null
  children: ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const observed = supplierImportDate(observedAt)
  return (
    <Collapsible className="@container/import-row px-2 py-1">
      <CollapsibleTrigger
        variant="row"
        className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-2.5 py-2.5 @lg/import-row:grid-cols-[minmax(9rem,2fr)_minmax(0,3fr)_8rem]"
      >
        <span className="flex min-w-0 items-center gap-2">
          <ChevronRight
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground group-data-[state=open]:rotate-90"
          />
          <span className="min-w-0 font-semibold wrap-anywhere">{title}</span>
        </span>
        {(summary || observed) && (
          <span className="col-span-2 row-start-2 min-w-0 pl-6 text-xs font-normal wrap-anywhere text-muted-foreground @lg/import-row:col-span-1 @lg/import-row:col-start-2 @lg/import-row:row-start-1 @lg/import-row:pl-0">
            {summary}
            {observed && <span className="block tabular-nums">{observed}</span>}
          </span>
        )}
        {status && (
          <Badge
            variant={warning ? 'warning' : 'outline'}
            className="col-start-2 row-start-1 justify-self-end @lg/import-row:col-start-3"
          >
            {status}
          </Badge>
        )}
      </CollapsibleTrigger>
      {progress !== undefined && (
        <Progress
          className="mx-2.5 mb-2 h-1.5 w-auto"
          value={progress}
          aria-label={t('pegolotti.suppliers.62cfac9881c0', 'Progress · {{value0}}', {
            value0: title
          })}
          aria-valuetext={summary}
        />
      )}
      <CollapsibleContent className="space-y-3 px-8 pt-1 pb-3">{children}</CollapsibleContent>
    </Collapsible>
  )
}
