import { ArrowRight, ChevronRight, CircleAlert } from 'lucide-react'
import {
  requestPegolottiNavigation,
  type PegolottiNavigationRequest
} from '@/app-shell/pegolotti-navigation-intent'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import type {
  PegolottiBasketEngine,
  PegolottiBasketResult
} from '../../../../shared/pegolotti-basket'
import { useTranslate } from '@/i18n/use-translate'
import { groupBasketIssues } from './basket-issue-groups'
import type { PegolottiStoreUnit } from '../../../../shared/pegolotti-restaurant-store'
import { PegolottiBasketPackFix } from './PegolottiBasketPackFix'

type Issue = NonNullable<PegolottiBasketEngine['issues']>[number]

export function basketIssuesForProduct(
  result: PegolottiBasketResult | null,
  productId: string
): Issue[] {
  return result?.engine?.issues?.filter((issue) => issue.productId === productId) ?? []
}

type IssueAction = { name: string; request: PegolottiNavigationRequest }

function issueAction(
  issue: Issue,
  profileId: string,
  t: ReturnType<typeof useTranslate>
): IssueAction | undefined {
  const { kind, cause, productId, supplierId, supplierProductId } = issue
  if ((cause === 'no-reading' || cause === 'reading-unreadable') && supplierId) {
    return {
      name: t('pegolotti.baskets.issueAction.refreshCatalogue', 'Refresh the catalogue'),
      request: { destination: 'suppliers', supplierId, importsFocus: { profileId } }
    }
  }
  if (kind === 'reference' && productId) {
    return {
      name: t('pegolotti.baskets.issueAction.openItem', 'Open in My store'),
      request: { destination: 'store', focus: { profileId, productId } }
    }
  }
  if (kind === 'conditions' && supplierId) {
    return {
      name: t('pegolotti.baskets.issueAction.purchaseTerms', 'Purchase terms'),
      request: { destination: 'suppliers', supplierId, conditionsFocus: { profileId } }
    }
  }
  if (kind === 'fulfillment' && supplierId) {
    return {
      name: t('pegolotti.baskets.issueAction.openSupplier', 'Open the supplier'),
      request: { destination: 'suppliers', supplierId }
    }
  }
  if (supplierId && supplierProductId) {
    return {
      name: t('pegolotti.baskets.issueAction.openOffer', 'Open the listing'),
      request: { destination: 'catalogue', supplierId, productId: supplierProductId }
    }
  }
  return undefined
}

function IssueReferences({ issues }: { issues: readonly Issue[] }) {
  const t = useTranslate()
  const names = [...new Set(issues.flatMap(({ offerName }) => (offerName ? [offerName] : [])))]
  if (names.length <= 1) {
    return names[0] ? <span className="block text-xs text-muted-foreground">{names[0]}</span> : null
  }
  return (
    <Collapsible>
      <CollapsibleTrigger asChild>
        <Button type="button" variant="disclosure" size="xs">
          <ChevronRight
            aria-hidden="true"
            className="transition-transform in-data-[state=open]:rotate-90"
          />
          {t('pegolotti.baskets.issueGroup.references', '{{count}} references', {
            count: names.length,
            defaultValue_one: '{{count}} reference'
          })}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="mt-1 space-y-0.5 pl-4 text-xs text-muted-foreground">
          {names.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
}

export function PegolottiBasketIssueList({
  issues,
  profileId,
  unit,
  onFixed
}: {
  issues: readonly Issue[]
  profileId?: string
  unit?: PegolottiStoreUnit
  onFixed?: (productId: string, supplierProductId: string) => void
}) {
  const t = useTranslate()
  if (!issues.length) {
    return null
  }
  return (
    <ul
      className="space-y-2 text-sm"
      aria-label={t('pegolotti.baskets.e98b141813a9', 'Issues to resolve')}
    >
      {groupBasketIssues(issues).map(({ key, supplierName, issues: grouped }) => {
        const [issue] = grouped
        if (!issue) {
          return null
        }
        const connectorLimit = issue.connectorLimit === true
        const packFix = unit && onFixed && issue.packaging && !connectorLimit
        const action = !packFix && !connectorLimit && profileId && issueAction(issue, profileId, t)
        return (
          <li key={key} className="flex flex-wrap items-start gap-x-2 gap-y-1">
            <span className="flex min-w-0 flex-1 items-start gap-2">
              <CircleAlert
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-status-warning-text"
              />
              <span className="min-w-0 wrap-anywhere">
                <Badge
                  variant={connectorLimit ? 'outline' : 'warning'}
                  className="mr-1.5 align-[1px]"
                >
                  {connectorLimit
                    ? t('pegolotti.baskets.issueOwner.connector', 'Connector limit')
                    : t('pegolotti.baskets.issueOwner.you', 'For you to do')}
                </Badge>
                {supplierName && <span className="font-medium">{supplierName} · </span>}
                {issue.message}
                {!packFix && <IssueReferences issues={grouped} />}
                {packFix &&
                  grouped.map((entry) => (
                    <PegolottiBasketPackFix
                      key={entry.supplierProductId}
                      issue={entry}
                      unit={unit}
                      onFixed={onFixed}
                    />
                  ))}
                {connectorLimit && (
                  <span className="block text-xs text-muted-foreground">
                    {t(
                      'pegolotti.baskets.issueOwner.connectorHint',
                      'Nothing to do on your side: this depends on what the connector reads from the supplier.'
                    )}
                  </span>
                )}
              </span>
            </span>
            {action && (
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => requestPegolottiNavigation(action.request)}
              >
                {action.name} <ArrowRight aria-hidden="true" />
              </Button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
