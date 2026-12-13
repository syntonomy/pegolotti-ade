import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import type {
  PegolottiActiveConnectorVersion,
  PegolottiConnectorLifecycle as Lifecycle
} from '../../../../shared/pegolotti-connector-lifecycle'

/** Title, explanation and state of the remove or restore confirmation. */
export function PegolottiConnectorLifecycleSummary({
  name,
  restoring,
  lifecycle,
  previous,
  error,
  proposal
}: {
  name: string
  restoring: boolean
  lifecycle: Lifecycle | null | undefined
  previous: Pick<PegolottiActiveConnectorVersion, 'dispatchId' | 'commit'> | undefined
  error: string | null
  proposal: boolean
}) {
  const t = useTranslate()
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {restoring
            ? t(
                'pegolotti.connectors.7eb7098463e6',
                'Restore the previous connector for {{value0}}?',
                { value0: name }
              )
            : t('pegolotti.connectors.4035578e91a0', 'Remove the connector for {{value0}}?', {
                value0: name
              })}
        </DialogTitle>
        <DialogDescription>
          {restoring
            ? t(
                'pegolotti.connectors.dae3aa022b96',
                'Pegolotti checks the previous version before enabling it for upcoming collections.'
              )
            : t(
                'pegolotti.connectors.db31c326f2ea',
                'Collections are paused. Invoices, orders, prices and the connection are preserved.'
              )}
        </DialogDescription>
      </DialogHeader>
      {lifecycle === undefined && (
        <p role="status" className="flex items-center gap-2 text-sm">
          <LoadingSpinner className="size-4" />{' '}
          {t('pegolotti.connectors.f9fc2058433c', 'Checking connector…')}
        </p>
      )}
      {(error || lifecycle === null) && (
        <p role="alert" className="text-sm text-destructive">
          {error ??
            (proposal
              ? t(
                  'pegolotti.connectors.8f04d3abc04a',
                  'The connector status changed or this action is unavailable.'
                )
              : t(
                  'pegolotti.connectors.a0669e61b02f',
                  'This action is unavailable for this connector.'
                ))}
        </p>
      )}
      {restoring && lifecycle?.status === 'active' && (
        <p className="text-sm text-muted-foreground">
          {previous?.commit === '0'.repeat(40)
            ? t('pegolotti.connectors.3b4330025feb', 'Initial Pegolotti version.')
            : previous
              ? t(
                  'pegolotti.connectors.e1a1a3f3acb0',
                  'A compatible previous version is available.'
                )
              : t('pegolotti.connectors.6c63e9a1aef2', 'No compatible previous version.')}
        </p>
      )}
    </>
  )
}
