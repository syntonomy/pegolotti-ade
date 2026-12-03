import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { PegolottiDeclaredCommercialConditions } from '../../../../shared/pegolotti-declared-commercial-conditions'
import { formatPegolottiDeclaredAnnualRebate } from './pegolotti-format'
import { PegolottiCommercialEffectDate } from './PegolottiCommercialEffectDate'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiCommercialConditionsProposal({
  proposal,
  scheduled,
  civilDate,
  busy,
  confirming,
  dirty,
  onRefresh,
  onConfirm
}: Pick<PegolottiDeclaredCommercialConditions, 'proposal' | 'scheduled' | 'civilDate'> & {
  busy: boolean
  confirming: boolean
  dirty: boolean
  onRefresh: () => void
  onConfirm: (id: string, effectiveFrom?: string, replacesVersionId?: string) => void
}) {
  const t = useTranslate()
  const [date, setDate] = useState('')
  const amendment = proposal?.amendment
  const chosenDate = amendment?.effectiveFrom ?? date
  const existing = scheduled?.find((version) => version.effectiveFrom === chosenDate)
  const pastDate = Boolean(chosenDate && civilDate && chosenDate < civilDate)
  return (
    <div className="space-y-2 rounded-md border border-border px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold">{t('pegolotti.desktop.6a29031af1e7', 'Proposed rules')}</h3>
          {proposal?.example && (
            <Badge variant="warning">{t('pegolotti.desktop.64479be36c9c', 'Test example')}</Badge>
          )}
        </div>
        <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={onRefresh}>
          <RefreshCw aria-hidden="true" /> {t('pegolotti.desktop.417d74811604', 'Refresh')}
        </Button>
      </div>
      {proposal ? (
        <>
          <p className="whitespace-pre-wrap wrap-anywhere">{proposal.summary}</p>
          <p className="text-sm text-muted-foreground">
            {formatPegolottiDeclaredAnnualRebate(proposal.annualRebate)}
          </p>
          {proposal.paymentDays !== undefined && (
            <p className="text-sm text-muted-foreground">
              {t('pegolotti.desktop.756aecf54b8c', 'Payment period ·')} {proposal.paymentDays}{' '}
              {t('pegolotti.desktop.d8c870365fa6', 'day(s)')}
            </p>
          )}
          <PegolottiCommercialEffectDate
            date={chosenDate}
            today={civilDate}
            replacesScheduled={Boolean(existing)}
            fixed={Boolean(amendment)}
            disabled={busy || Boolean(amendment)}
            onChange={setDate}
          />
          {amendment && (
            <div className="space-y-1 text-xs text-muted-foreground">
              <p>
                {t('pegolotti.desktop.3d0a2bac1148', 'Partial amendment ·')}{' '}
                {amendment.retainedRuleIds.length}{' '}
                {t('pegolotti.desktop.af9a8b0cde1a', 'agreement rule(s) preserved.')}
              </p>
              {amendment.clauses.length > 0 && (
                <ul className="list-disc space-y-1 pl-4">
                  {amendment.clauses.map((clause) => (
                    <li key={clause}>
                      <q>{clause}</q>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <Button
            type="button"
            size="sm"
            disabled={busy || dirty || pastDate}
            onClick={() => onConfirm(proposal.id, chosenDate || undefined, existing?.versionId)}
          >
            {confirming
              ? t('pegolotti.desktop.81860a024ec5', 'Confirming…')
              : existing
                ? t('pegolotti.desktop.8060c9316972', 'Replace scheduled rules')
                : chosenDate && civilDate && chosenDate > civilDate
                  ? t('pegolotti.desktop.d00c31e9f8ce', 'Schedule these rules')
                  : t('pegolotti.desktop.0d994ae72083', 'Confirm these rules')}
          </Button>
        </>
      ) : (
        <p className="text-muted-foreground">
          {t('pegolotti.desktop.9ca885831727', 'No suggestions for the saved text.')}
        </p>
      )}
    </div>
  )
}
