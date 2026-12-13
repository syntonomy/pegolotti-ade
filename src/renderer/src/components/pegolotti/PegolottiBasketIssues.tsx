import { ArrowRight, CircleAlert } from 'lucide-react'
import {
  requestPegolottiNavigation,
  type PegolottiNavigationRequest
} from '@/app-shell/pegolotti-navigation-intent'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type {
  PegolottiBasketEngine,
  PegolottiBasketResult
} from '../../../../shared/pegolotti-basket'
import { pegolottiSupplierName } from '../../../../shared/pegolotti'
import { useTranslate } from '@/i18n/use-translate'

type Issue = NonNullable<PegolottiBasketEngine['issues']>[number]

// Offer and stock readings come from the connector: the owner cannot settle them here.
function isConnectorLimit({ kind }: Issue): boolean {
  return kind === 'offer' || kind === 'availability'
}

export function basketIssuesForProduct(
  result: PegolottiBasketResult | null,
  productId: string
): Issue[] {
  return result?.engine?.issues?.filter((issue) => issue.productId === productId) ?? []
}

function issueAction(
  issue: Issue,
  profileId: string
): { name: string; request: PegolottiNavigationRequest } | undefined {
  const { kind, productId, supplierId, supplierProductId } = issue
  if (kind === 'reference' && productId) {
    return {
      name: 'Voir l’article',
      request: { destination: 'store', focus: { profileId, productId } }
    }
  }
  if (kind === 'conditions' && supplierId) {
    return {
      name: 'Conditions d’achat',
      request: { destination: 'suppliers', supplierId, conditionsFocus: { profileId } }
    }
  }
  if (kind === 'fulfillment' && supplierId) {
    return { name: 'Voir le fournisseur', request: { destination: 'suppliers', supplierId } }
  }
  if (supplierId && supplierProductId) {
    return {
      name: 'Voir la fiche',
      request: { destination: 'catalogue', supplierId, productId: supplierProductId }
    }
  }
  return undefined
}

export function PegolottiBasketIssueList({
  issues,
  profileId
}: {
  issues: readonly Issue[]
  profileId?: string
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
      {issues.map((issue, index) => {
        const action = profileId && issueAction(issue, profileId)
        return (
          <li
            key={JSON.stringify([
              issue.kind,
              issue.productId,
              issue.supplierId,
              issue.supplierProductId,
              index
            ])}
            className="flex flex-wrap items-start gap-x-2 gap-y-1"
          >
            <span className="flex min-w-0 flex-1 items-start gap-2">
              <CircleAlert
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-status-warning-text"
              />
              <span className="wrap-anywhere">
                <Badge
                  variant={isConnectorLimit(issue) ? 'outline' : 'warning'}
                  className="mr-1.5 align-[1px]"
                >
                  {isConnectorLimit(issue)
                    ? t('pegolotti.baskets.issueOwner.connector', 'Connector limit')
                    : t('pegolotti.baskets.issueOwner.you', 'For you to do')}
                </Badge>
                {issue.supplierId && (
                  <span className="font-medium">{pegolottiSupplierName(issue.supplierId)} · </span>
                )}
                {issue.message}
                {isConnectorLimit(issue) && (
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
