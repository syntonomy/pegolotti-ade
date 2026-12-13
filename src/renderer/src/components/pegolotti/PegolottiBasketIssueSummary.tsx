import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiBasketIssue } from '../../../../shared/pegolotti-basket'
import { summarizeBasketIssues } from './basket-issue-groups'

export function PegolottiBasketIssueSummary({
  issues
}: {
  issues: readonly PegolottiBasketIssue[]
}) {
  const t = useTranslate()
  const { blockedItems, storeItems, unreadSuppliers } = summarizeBasketIssues(issues)
  return (
    <div className="space-y-1">
      <p className="font-medium">
        {blockedItems
          ? t(
              'pegolotti.baskets.issueSummary.blocked',
              'No basket yet: {{count}} items are blocked.',
              {
                count: blockedItems,
                defaultValue_one: 'No basket yet: {{count}} item is blocked.'
              }
            )
          : t('pegolotti.baskets.45ad19c31caa', 'The allocation needs verification.')}
      </p>
      <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
        {storeItems > 0 && (
          <li>
            {t(
              'pegolotti.baskets.issueSummary.store',
              '{{count}} items have a reference or pack size to settle in My store: use “Open in My store” under each item.',
              {
                count: storeItems,
                defaultValue_one:
                  '{{count}} item has a reference or pack size to settle in My store: use “Open in My store” under it.'
              }
            )}
          </li>
        )}
        {unreadSuppliers.length > 0 && (
          <li>
            {t(
              'pegolotti.baskets.issueSummary.unread',
              'References not read today from {{suppliers}}: refresh their catalogue, then calculate again.',
              { suppliers: unreadSuppliers.join(', ') }
            )}
          </li>
        )}
        {blockedItems > 0 && storeItems === 0 && unreadSuppliers.length === 0 && (
          <li>
            {t(
              'pegolotti.baskets.issueSummary.other',
              'Read the reason under each item in the list, then calculate again.'
            )}
          </li>
        )}
      </ul>
    </div>
  )
}
