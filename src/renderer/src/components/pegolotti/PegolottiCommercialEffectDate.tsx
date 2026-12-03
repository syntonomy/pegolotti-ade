import { useId } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiCommercialEffectDate({
  date,
  today,
  replacesScheduled,
  fixed,
  disabled,
  onChange
}: {
  date?: string
  today?: string
  replacesScheduled: boolean
  fixed?: boolean
  disabled: boolean
  onChange: (date: string) => void
}) {
  const t = useTranslate()
  const id = useId()
  const hintId = useId()
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{t('pegolotti.desktop.9ed08eddcb67', 'Effective date')}</Label>
      <Input
        id={id}
        type="date"
        min={today}
        value={date ?? ''}
        disabled={disabled}
        className="w-fit"
        aria-describedby={hintId}
        onChange={(event) => onChange(event.target.value)}
      />
      <p id={hintId} className="text-xs text-muted-foreground">
        {replacesScheduled
          ? t(
              'pegolotti.desktop.3e381d75c931',
              'Rules are already planned for this date. Their version will remain in the history.'
            )
          : fixed
            ? t(
                'pegolotti.desktop.6c5a4de928e0',
                'This date determines the reference agreement used to prepare the amendment.'
              )
            : t(
                'pegolotti.desktop.bf4ccd4a4a12',
                'Without a selected date, rules apply upon confirmation.'
              )}
      </p>
    </div>
  )
}
