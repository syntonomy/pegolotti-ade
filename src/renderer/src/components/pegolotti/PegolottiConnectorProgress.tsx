import {
  CheckCircle2,
  Circle,
  CircleAlert,
  CircleDashed,
  CircleOff,
  Loader2,
  Minus
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/class-names'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import type {
  PegolottiConnectorProgress as Progress,
  PegolottiConnectorProgressCapability,
  PegolottiConnectorProgressState as State
} from '../../../../shared/pegolotti-connector-progress'

const columns = ['discovery', 'script', 'test'] as const
type Phase = (typeof columns)[number]
type Capability = PegolottiConnectorProgressCapability['id']

function combined(states: State[]): State {
  const supported = states.filter((state) => state !== 'unsupported')
  if (!supported.length) {
    return 'unsupported'
  }
  if (supported.includes('failed')) {
    return 'failed'
  }
  if (supported.includes('running')) {
    return 'running'
  }
  if (supported.includes('pending')) {
    return 'pending'
  }
  return 'verified'
}

function partlyVerified(states: State[]): boolean {
  return (
    states.includes('verified') &&
    states.includes('pending') &&
    !states.includes('running') &&
    !states.includes('failed')
  )
}

function stateLabels(t: Translate) {
  return {
    pending: t('pegolotti.connectorProgress.pending', 'To do'),
    running: t('pegolotti.connectorProgress.running', 'In progress'),
    verified: t('pegolotti.connectorProgress.verified', 'Verified'),
    failed: t('pegolotti.connectorProgress.failed', 'Needs attention'),
    unsupported: t('pegolotti.connectorProgress.unsupported', 'Not supported')
  }
}

function ProgressStatus({
  state,
  native,
  notApplicable = false,
  compact = true,
  partial = false
}: {
  state: State
  native?: boolean
  notApplicable?: boolean
  compact?: boolean
  partial?: boolean
}) {
  const t = useTranslate()
  const Icon = notApplicable
    ? Minus
    : partial
      ? CircleDashed
      : state === 'unsupported'
        ? CircleOff
        : state === 'verified'
          ? CheckCircle2
          : state === 'running'
            ? Loader2
            : state === 'failed'
              ? CircleAlert
              : Circle
  return (
    <Badge
      variant={
        notApplicable || state === 'pending' || state === 'unsupported'
          ? 'comingSoon'
          : state === 'verified'
            ? 'success'
            : state === 'running'
              ? 'warning'
              : 'destructive'
      }
      className="max-w-full whitespace-normal text-center"
    >
      <Icon
        aria-hidden="true"
        className={cn(
          'shrink-0',
          state === 'running' && !notApplicable && 'animate-spin motion-reduce:animate-none'
        )}
      />
      <span className={cn(compact && 'sr-only @[36rem]/connector-progress:not-sr-only')}>
        {notApplicable
          ? t('pegolotti.connectorProgress.notApplicable', 'Not applicable')
          : partial
            ? t('pegolotti.connectorProgress.partlyVerified', 'Partly verified')
            : native && state === 'verified'
              ? t('pegolotti.connectorProgress.native', 'Built in')
              : stateLabels(t)[state]}
      </span>
    </Badge>
  )
}

export function PegolottiConnectorProgress({
  progress
}: {
  progress?: Progress
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const steps = progress?.steps ?? []
  const capabilities = progress?.capabilities ?? []
  const step = (id: Progress['steps'][number]['id']) =>
    steps.find((entry) => entry.id === id)?.state ?? 'pending'
  const phases = (ids: Capability[], phase: Phase) =>
    ids.map((id) => capabilities.find((entry) => entry.id === id)?.phases[phase] ?? 'pending')
  const native = (ids: Capability[]) =>
    ids.every((id) => {
      const entry = capabilities.find((capability) => capability.id === id)
      return entry?.implementation === 'native' || entry?.phases.script === 'unsupported'
    })
  const details = {
    'image-load-unverified': t(
      'pegolotti.connectorProgress.imagesUnverified',
      'Images not yet verified'
    ),
    'checkout-unverified': t(
      'pegolotti.connectorProgress.checkoutUnverified',
      'Checkout not yet verified'
    ),
    sampled: t('pegolotti.connectorProgress.sampled', 'Sample checked'),
    partial: t('pegolotti.connectorProgress.partial', 'Partial coverage')
  }
  const notes = (ids: Capability[]) =>
    [
      ...new Set(
        capabilities.flatMap((entry) =>
          ids.includes(entry.id) && entry.detail ? [details[entry.detail]] : []
        )
      )
    ].join(' · ')
  const labels = {
    discovery: t('pegolotti.connectorProgress.discovery', 'Discovery'),
    script: t('pegolotti.connectorProgress.script', 'Script'),
    test: t('pegolotti.connectorProgress.test', 'Test')
  }
  const functions: { label: string; ids: Capability[] }[] = [
    {
      label: t('pegolotti.connectorProgress.products', 'Products / prices'),
      ids: ['catalogue', 'prices', 'photos', 'stock']
    },
    { label: t('pegolotti.connectorProgress.promotions', 'Promotions'), ids: ['promotions'] },
    { label: t('pegolotti.connectorProgress.orders', 'Orders'), ids: ['orders'] },
    { label: t('pegolotti.connectorProgress.invoices', 'Invoices'), ids: ['invoices'] },
    { label: t('pegolotti.connectorProgress.cart', 'Cart / checkout'), ids: ['cart', 'checkout'] },
    {
      label: t('pegolotti.connectorProgress.quantities', 'Minimums / increments'),
      ids: ['minQuantity', 'quantityStep', 'orderRequirements']
    }
  ]
  const connection = step('connection')
  const activity = progress?.lastActivity
  const observedAt = activity ? new Date(activity.observedAt) : undefined
  const activityTime =
    observedAt && Number.isFinite(observedAt.getTime())
      ? {
          dateTime: observedAt.toISOString(),
          label: new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(
            observedAt
          )
        }
      : undefined
  const activityLabels = {
    connection: t('pegolotti.connectorProgress.connection', 'Connection'),
    discovery: labels.discovery,
    scripts: labels.script,
    tests: t('pegolotti.connectorProgress.tests', 'Tests'),
    activation: t('pegolotti.connectorProgress.activation', 'Activation')
  }
  return (
    <section
      className="@container/connector-progress min-w-0 space-y-3"
      aria-label={t('pegolotti.connectorProgress.title', 'Creation progress')}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">
          {t('pegolotti.connectorProgress.title', 'Creation progress')}
        </h3>
        {activity && (
          <p role="status" className="flex flex-wrap gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span>
              {t('pegolotti.connectorProgress.lastActivity', 'Latest activity')}:{' '}
              {activityLabels[activity.kind]} · {stateLabels(t)[activity.state]}
            </span>
            {activityTime && <time dateTime={activityTime.dateTime}>{activityTime.label}</time>}
          </p>
        )}
      </div>
      <div className="overflow-hidden rounded-md border border-border">
        <table className="w-full table-fixed text-sm">
          <thead className="bg-muted text-muted-foreground">
            <tr>
              <th scope="col" className="w-1/3 px-3 py-2 text-left text-xs font-medium">
                {t('pegolotti.connectorProgress.function', 'Function')}
              </th>
              {columns.map((column) => (
                <th
                  key={column}
                  scope="col"
                  className="px-1 py-2 text-center text-2xs font-medium @[36rem]/connector-progress:px-2"
                >
                  {labels[column]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            <tr>
              <th scope="row" className="px-3 py-3 text-left text-xs font-medium wrap-anywhere">
                {activityLabels.connection}
              </th>
              <td className="px-1 py-2 text-center @[36rem]/connector-progress:px-2">
                <ProgressStatus state={connection} />
              </td>
              <td className="px-1 py-2 text-center @[36rem]/connector-progress:px-2">
                <ProgressStatus state="unsupported" notApplicable />
              </td>
              <td className="px-1 py-2 text-center @[36rem]/connector-progress:px-2">
                <ProgressStatus state={connection} />
              </td>
            </tr>
            {functions.map(({ label, ids }) => (
              <tr key={ids[0]}>
                <th scope="row" className="px-3 py-3 text-left text-xs font-medium wrap-anywhere">
                  {label}
                  {notes(ids) && (
                    <span className="mt-1 block text-2xs font-normal text-muted-foreground">
                      {notes(ids)}
                    </span>
                  )}
                </th>
                {columns.map((phase) => (
                  <td
                    key={phase}
                    className="px-1 py-2 text-center @[36rem]/connector-progress:px-2"
                  >
                    <ProgressStatus
                      state={combined(phases(ids, phase))}
                      partial={partlyVerified(phases(ids, phase))}
                      native={phase === 'script' && native(ids)}
                    />
                  </td>
                ))}
              </tr>
            ))}
            <tr>
              <th scope="row" className="px-3 py-3 text-left text-xs font-medium wrap-anywhere">
                {t('pegolotti.connectorProgress.activationTests', 'Tests / activation')}
              </th>
              {columns.map((phase) => (
                <td key={phase} className="px-1 py-2 text-center @[36rem]/connector-progress:px-2">
                  <ProgressStatus
                    state={combined([step('tests'), step('activation')])}
                    partial={partlyVerified([step('tests'), step('activation')])}
                    notApplicable={phase !== 'test'}
                  />
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <ul
        className="flex flex-wrap gap-2 @[36rem]/connector-progress:hidden"
        aria-label={t('pegolotti.connectorProgress.legend', 'Status legend')}
      >
        {(['verified', 'running', 'failed', 'pending', 'unsupported'] as const).map((state) => (
          <li key={state}>
            <ProgressStatus state={state} compact={false} />
          </li>
        ))}
        <li>
          <ProgressStatus state="unsupported" notApplicable compact={false} />
        </li>
        <li>
          <ProgressStatus state="pending" partial compact={false} />
        </li>
      </ul>
    </section>
  )
}
