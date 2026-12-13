import { pegolottiSupplierName } from '../../../../shared/pegolotti'
import type { PegolottiBasketIssue } from '../../../../shared/pegolotti-basket'

export type BasketIssueGroup = {
  key: string
  supplierName?: string
  issues: PegolottiBasketIssue[]
}

/** One line per supplier and reason: fifteen references with the same blocker read as one task. */
export function groupBasketIssues(issues: readonly PegolottiBasketIssue[]): BasketIssueGroup[] {
  const groups = new Map<string, BasketIssueGroup>()
  for (const issue of issues) {
    const key = JSON.stringify([
      issue.productId,
      issue.supplierId,
      issue.kind,
      issue.cause,
      issue.message,
      issue.connectorLimit === true
    ])
    const group = groups.get(key)
    if (group) {
      group.issues.push(issue)
      continue
    }
    groups.set(key, {
      key,
      supplierName:
        issue.supplierName ?? (issue.supplierId && pegolottiSupplierName(issue.supplierId)),
      issues: [issue]
    })
  }
  return [...groups.values()]
}

const storeCauses = new Set<PegolottiBasketIssue['cause']>([
  'pack-unknown',
  'packaging-changed',
  'reference-missing'
])

export function summarizeBasketIssues(issues: readonly PegolottiBasketIssue[]) {
  const blocked = new Set<string>()
  const inStore = new Set<string>()
  const unread = new Set<string>()
  for (const { productId, cause, supplierId, supplierName } of issues) {
    if (!productId) {
      continue
    }
    blocked.add(productId)
    if (storeCauses.has(cause)) {
      inStore.add(productId)
    }
    if (cause === 'no-reading' && supplierId) {
      unread.add(supplierName ?? pegolottiSupplierName(supplierId))
    }
  }
  return { blockedItems: blocked.size, storeItems: inStore.size, unreadSuppliers: [...unread] }
}
