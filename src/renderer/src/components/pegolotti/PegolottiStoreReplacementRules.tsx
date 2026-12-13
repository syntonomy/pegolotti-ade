import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useEffect, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiStoreReplacementRules as Rules } from '../../../../shared/pegolotti-restaurant-store'

type Choice = Omit<Rules, 'updatedAt'>

const brandChoices = ['same-brand', 'any-brand'] as const satisfies readonly Choice['brand'][]
const sizeChoices = ['same-size', 'close-size'] as const satisfies readonly Choice['size'][]

function isActiveProfile(profileId: string): boolean {
  const state = useAppStore.getState()
  return state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
}

function RuleChoice<T extends string>({
  label,
  value,
  choices,
  options,
  disabled,
  onChange
}: {
  label: string
  value: T
  choices: readonly T[]
  options: Record<T, string>
  disabled: boolean
  onChange: (value: T) => void
}) {
  const labelId = useId()
  return (
    <div className="space-y-1.5">
      <p id={labelId} className="text-sm font-medium">
        {label}
      </p>
      <RadioGroup
        aria-labelledby={labelId}
        value={value}
        onValueChange={(next) => {
          const chosen = choices.find((key) => key === next)
          if (chosen) {
            onChange(chosen)
          }
        }}
        disabled={disabled}
        layout="cards"
      >
        {choices.map((key) => (
          <RadioGroupItem key={key} value={key} variant="card">
            <span className="text-sm">{options[key]}</span>
          </RadioGroupItem>
        ))}
      </RadioGroup>
    </div>
  )
}

/** Asks once which replacements the owner accepts, so the Products Agent stops asking per article. */
export function PegolottiStoreReplacementRules({ profileId }: { profileId: string }) {
  const t = useTranslate()
  const api = window.api?.pegolotti?.restaurantStore
  const [rules, setRules] = useState<Rules | null>()
  const [editing, setEditing] = useState(false)
  const [choice, setChoice] = useState<Choice>({ brand: 'same-brand', size: 'same-size' })
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const load = api?.replacementRules
    if (!load) {
      return
    }
    let active = true
    void load().then(
      (result) => {
        if (active && isActiveProfile(profileId)) {
          setRules(result)
          if (result) {
            setChoice({ brand: result.brand, size: result.size })
          }
        }
      },
      () => undefined
    )
    return () => {
      active = false
    }
  }, [api, profileId])

  const save = api?.setReplacementRules
  if (rules === undefined || !save) {
    return null
  }
  const brands: Record<Choice['brand'], string> = {
    'same-brand': t('pegolotti.replacementRules.sameBrand', 'Same brand only'),
    'any-brand': t('pegolotti.replacementRules.anyBrand', 'Any brand')
  }
  const sizes: Record<Choice['size'], string> = {
    'same-size': t('pegolotti.replacementRules.sameSize', 'Same weight or volume per item'),
    'close-size': t('pegolotti.replacementRules.closeSize', 'A close weight or volume is fine')
  }
  if (rules && !editing) {
    return (
      <section className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-4 py-3">
        <p className="text-sm">
          <span className="font-medium">
            {t('pegolotti.replacementRules.summary', 'Your replacement rules:')}
          </span>{' '}
          <span className="text-muted-foreground">
            {brands[rules.brand]} · {sizes[rules.size]}
          </span>
        </p>
        <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(true)}>
          {t('pegolotti.replacementRules.change', 'Change')}
        </Button>
      </section>
    )
  }
  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-4">
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">
          {t('pegolotti.replacementRules.title', 'Which replacements do you accept?')}
        </h3>
        <p className="text-sm text-muted-foreground">
          {t(
            'pegolotti.replacementRules.description',
            'Answer once: the Products Agent applies these rules to every item and only asks you about real doubts on what a product is.'
          )}
        </p>
        {rules === null && (
          <p className="text-sm text-muted-foreground">
            {t(
              'pegolotti.replacementRules.strictUntilAnswered',
              'Until you answer, only strictly identical replacements are applied: same brand, same weight or volume, same pack. Everything else stays a suggestion.'
            )}
          </p>
        )}
      </div>
      <RuleChoice
        label={t('pegolotti.replacementRules.brand', 'Brand')}
        value={choice.brand}
        choices={brandChoices}
        options={brands}
        disabled={saving}
        onChange={(brand) => setChoice((current) => ({ ...current, brand }))}
      />
      <RuleChoice
        label={t('pegolotti.replacementRules.size', 'Size')}
        value={choice.size}
        choices={sizeChoices}
        options={sizes}
        disabled={saving}
        onChange={(size) => setChoice((current) => ({ ...current, size }))}
      />
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {t('pegolotti.replacementRules.failed', 'Your rules could not be saved.')}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {rules && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={saving}
            onClick={() => setEditing(false)}
          >
            {t('pegolotti.replacementRules.cancel', 'Cancel')}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          disabled={saving}
          onClick={async () => {
            if (saving || !isActiveProfile(profileId)) {
              return
            }
            setSaving(true)
            setFailed(false)
            await finishPegolottiAction(
              async () => {
                try {
                  const saved = await save(choice)
                  if (isActiveProfile(profileId)) {
                    setRules(saved)
                    setEditing(false)
                  }
                } catch {
                  if (isActiveProfile(profileId)) {
                    setFailed(true)
                  }
                }
              },
              () => setSaving(false)
            )
          }}
        >
          {t('pegolotti.replacementRules.save', 'Save my rules')}
        </Button>
      </div>
    </section>
  )
}
