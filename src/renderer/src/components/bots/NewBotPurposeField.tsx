// New bot's optional purpose, the name's quieter subtitle: a typed purpose seeds SOUL.md the way a template's does.
// New bot's optional purpose, the name's quieter subtitle: a typed purpose seeds SOUL.md the way a template's does.
// New bot's optional purpose, the name's quieter subtitle: a typed purpose seeds SOUL.md the way a template's does.
// New bot's optional purpose, the name's quieter subtitle: a typed purpose seeds SOUL.md the way a template's does.
// New bot's optional purpose, the name's quieter subtitle: a typed purpose seeds SOUL.md the way a template's does.
// New bot's optional purpose, the name's quieter subtitle: a typed purpose seeds SOUL.md the way a template's does.
// New bot's optional purpose, the name's quieter subtitle: a typed purpose seeds SOUL.md the way a template's does.
// New bot's optional purpose, the name's quieter subtitle: a typed purpose seeds SOUL.md the way a template's does.
import { ImeTextarea } from '@/lib/text-input/ime/ime-text-field'
import { BARE_CAPTION_CLASS } from './new-bot-bare-fields'
import { useTranslate } from '@/i18n/use-translate'
import { useId } from 'react'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

/** BotProposalSeedSchema.purpose's limit. */
const PURPOSE_MAX_LENGTH = 200
const ASSISTANT_INSTRUCTIONS_MAX_LENGTH = 500

export function NewBotPurposeField({
  value,
  onChange,
  simple = false
}: {
  value: string
  onChange: (value: string) => void
  simple?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const purposeId = useId()
  const PurposeInput = simple ? Textarea : ImeTextarea
  const maxLength = simple ? ASSISTANT_INSTRUCTIONS_MAX_LENGTH : PURPOSE_MAX_LENGTH
  return (
    <div className={simple ? 'space-y-2' : undefined}>
      {simple && (
        <Label htmlFor={purposeId}>{t('pegolotti.assistants.c7f807a4ed39', 'Task')}</Label>
      )}
      <PurposeInput
        id={purposeId}
        className={simple ? undefined : BARE_CAPTION_CLASS}
        rows={simple ? 3 : 1}
        autoComplete="off"
        aria-label={
          simple
            ? t('pegolotti.assistants.c7f807a4ed39', 'Task')
            : t('bots.new.purposeLabel', 'Purpose')
        }
        value={value}
        maxLength={maxLength}
        placeholder={
          simple
            ? t('pegolotti.assistants.3ebede20056c', 'Describe what it should handle')
            : t('bots.new.purposePlaceholder', 'Describe its job (optional)')
        }
        onChange={(event) => onChange(event.target.value)}
      />
      {value.length >= maxLength - 40 ? (
        <p className="text-center text-xs text-muted-foreground tabular-nums">
          {value.length}/{maxLength}
        </p>
      ) : null}
    </div>
  )
}
