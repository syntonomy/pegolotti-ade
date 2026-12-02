import { useId } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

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
  const id = useId()
  const hintId = useId()
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>Date de prise d’effet</Label>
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
          ? 'Des règles sont déjà prévues à cette date. Leur version restera dans l’historique.'
          : fixed
            ? 'Cette date détermine l’accord de référence utilisé pour préparer l’avenant.'
            : 'Sans date choisie, les règles s’appliquent dès la confirmation.'}
      </p>
    </div>
  )
}
