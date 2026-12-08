import type { Translate } from '@/i18n/use-translate'
import type { PegolottiConnectorRequestOverview } from '../../../../shared/pegolotti-connector-requests'

export function pegolottiConnectorRequestState(
  request: PegolottiConnectorRequestOverview,
  t: Translate
): {
  label: string
  variant: 'outline' | 'secondary' | 'warning'
  needsAttention: boolean
  verified?: boolean
} {
  const labels = {
    pending: t('pegolotti.connectorRequests.pending', 'Waiting to start'),
    ready: t('pegolotti.connectorRequests.ready', 'Ready to start'),
    dispatched: t('pegolotti.connectorRequests.dispatched', 'In progress'),
    completed: t('pegolotti.connectorRequests.completed', 'Agent work completed'),
    failed: t('pegolotti.connectorRequests.failed', 'Failed'),
    blocked: t('pegolotti.connectorRequests.blocked', 'Blocked'),
    cancelled: t('pegolotti.connectorRequests.cancelled', 'Cancelled')
  }
  const failed = request.state === 'failed' || request.state === 'blocked'
  if (request.activationPending) {
    return {
      label: t('pegolotti.suppliers.f47983e39304', 'Checking'),
      variant: 'secondary',
      needsAttention: false
    }
  }
  return {
    label: labels[request.state],
    variant: failed ? 'warning' : request.state === 'dispatched' ? 'secondary' : 'outline',
    needsAttention:
      failed ||
      request.state === 'pending' ||
      request.state === 'ready' ||
      (request.state === 'dispatched' &&
        request.portalStatus !== 'connected' &&
        request.portalStatus !== 'opening')
  }
}
