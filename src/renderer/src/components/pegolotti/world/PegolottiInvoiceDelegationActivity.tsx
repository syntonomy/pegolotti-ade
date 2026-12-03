import {
  PegolottiInvoiceDelegationAction,
  pegolottiDelegationStatus
} from '@/components/pegolotti/PegolottiInvoiceDelegationAction'
import { Badge } from '@/components/ui/badge'
import type { PegolottiInvoiceDelegationActivity as InvoiceDelegation } from '../../../../../shared/pegolotti-invoice-delegation-link'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiInvoiceDelegationActivity({
  activity,
  recipientName,
  onOpened
}: {
  activity: InvoiceDelegation
  recipientName: string
  onOpened?: () => void
}) {
  const t = useTranslate()
  const { hasIssue, label } = pegolottiDelegationStatus(activity)
  return (
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2 text-xs" role="status">
        <span>
          {t('pegolotti.invoices.0a6d2c2b6e7f', 'Invoice tracking ·')} {activity.supplierName}
        </span>
        <Badge variant={hasIssue ? 'warning' : 'secondary'}>{label}</Badge>
      </div>
      <PegolottiInvoiceDelegationAction
        key={`${activity.dispatchId}:${activity.taskStatus}:${activity.dispatchStatus}`}
        profileId={activity.profileId}
        runId={activity.runId}
        taskId={activity.taskId}
        dispatchId={activity.dispatchId}
        senderSessionId={activity.senderSessionId}
        recipientSessionId={activity.recipientSessionId}
        recipientName={recipientName}
        onOpened={onOpened}
      />
    </div>
  )
}
