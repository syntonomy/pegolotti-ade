import {
  finishPegolottiAction,
  failPegolottiAction
} from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useId, useRef, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useMountedRef } from '@/hooks/useMountedRef'
import { createNonSecureContextUuid as createBrowserUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import {
  pegolottiCreateRecipeSchema,
  type PegolottiRecipeArchiveApi,
  type PegolottiRecipeArchiveTarget,
  type PegolottiRecipeArchiveUnit,
  type PegolottiRecipeDraft
} from '../../../../shared/pegolotti-recipe-archive'
import { useTranslate } from '@/i18n/use-translate'

const units: Record<PegolottiRecipeArchiveUnit, string> = {
  unknown: 'À préciser',
  kg: 'kg',
  g: 'g',
  l: 'L',
  ml: 'mL',
  piece: 'Pièce'
}

function newIngredient() {
  return {
    id: createBrowserUuid(),
    name: '',
    quantity: '',
    unit: 'unknown' as PegolottiRecipeArchiveUnit
  }
}

type FormProps = {
  profileId: string
  create: PegolottiRecipeArchiveApi['create']
  onCreated(target: PegolottiRecipeArchiveTarget): void
  imported?: { importId: string; sourceName: string; draft: PegolottiRecipeDraft }
}

function CreateRecipeForm({
  create,
  profileId,
  onCreated,
  imported
}: FormProps): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const mounted = useMountedRef()
  const attempt = useRef<{ fingerprint: string; commandId: string } | null>(null)
  const [name, setName] = useState(imported?.draft.name ?? '')
  const [portions, setPortions] = useState(imported?.draft.portions?.toString() ?? '')
  const [ingredients, setIngredients] = useState(
    () =>
      imported?.draft.ingredients.map(({ name, quantity, unit }) => ({
        id: createBrowserUuid(),
        name,
        quantity: quantity?.toString() ?? '',
        unit
      })) ?? [newIngredient()]
  )
  const [instructions, setInstructions] = useState(imported?.draft.instructions.join('\n') ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()

  function changeIngredient(
    id: string,
    edit: Partial<Omit<ReturnType<typeof newIngredient>, 'id'>>
  ): void {
    setIngredients((rows) => rows.map((row) => (row.id === id ? { ...row, ...edit } : row)))
  }

  async function submit(): Promise<void> {
    const values = {
      name,
      portions: portions === '' ? null : Number(portions),
      ingredients: ingredients.map(({ name, quantity, unit }) => ({
        name,
        quantity: quantity === '' ? null : Number(quantity),
        unit
      })),
      instructions: instructions
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    }
    const fingerprint = JSON.stringify(values)
    if (attempt.current?.fingerprint !== fingerprint) {
      attempt.current = { fingerprint, commandId: createBrowserUuid() }
    }
    const request = pegolottiCreateRecipeSchema.safeParse({
      ...values,
      profileId,
      ...(imported && { importId: imported.importId }),
      commandId: attempt.current.commandId
    })
    if (!request.success) {
      setError('Vérifie le nom de la fiche, les ingrédients et les quantités renseignées.')
      return
    }
    setSaving(true)
    setError(undefined)
    await finishPegolottiAction(
      async () => {
        try {
          const detail = await create(request.data)
          if (detail.status !== 'historical') {
            failPegolottiAction('La fiche est indisponible.')
          }
          if (mounted.current) {
            onCreated(detail.target)
          }
        } catch {
          if (mounted.current) {
            setError('La fiche n’a pas pu être créée. Réessaie depuis Recettes.')
          }
        }
      },
      () => {
        if (mounted.current) {
          setSaving(false)
        }
      }
    )
  }

  return (
    <form
      className="flex min-h-0 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!saving) {
          void submit()
        }
      }}
    >
      <fieldset
        disabled={saving}
        className="scrollbar-sleek min-h-0 space-y-4 overflow-y-auto px-1 py-1"
      >
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_9rem]">
          <div className="space-y-1">
            <Label htmlFor={`${id}-name`}>{t('pegolotti.menu.3d4c2f0ae001', 'Sheet name')}</Label>
            <Input
              id={`${id}-name`}
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              maxLength={240}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${id}-portions`}>
              {t('pegolotti.menu.56a0e57f1bcc', 'Starting portions')}
            </Label>
            <Input
              id={`${id}-portions`}
              value={portions}
              onChange={(event) => setPortions(event.target.value)}
              type="number"
              step="any"
              min={0.001}
              max={100_000}
            />
          </div>
        </div>
        <div className="space-y-3">
          {ingredients.map((row, index) => (
            <fieldset key={row.id} className="rounded-md border border-border px-3 pb-3">
              <legend className="px-1 text-sm font-medium">
                {t('pegolotti.menu.bc93dc4c88f8', 'Ingredient')} {index + 1}
              </legend>
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[minmax(0,1fr)_6rem_7rem_auto]">
                <div className="col-span-full space-y-1 sm:col-span-1">
                  <Label htmlFor={`${row.id}-name`}>
                    {t('pegolotti.menu.c52cabb10195', 'Name')}
                  </Label>
                  <Input
                    id={`${row.id}-name`}
                    value={row.name}
                    onChange={(event) => changeIngredient(row.id, { name: event.target.value })}
                    required
                    maxLength={240}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`${row.id}-quantity`}>
                    {t('pegolotti.menu.97bb77d1d22e', 'Quantity')}
                  </Label>
                  <Input
                    id={`${row.id}-quantity`}
                    type="number"
                    step="any"
                    min={0.001}
                    max={1_000_000}
                    value={row.quantity}
                    onChange={(event) => changeIngredient(row.id, { quantity: event.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`${row.id}-unit`}>
                    {t('pegolotti.menu.944813fbd22a', 'Unit')}
                  </Label>
                  <Select
                    value={row.unit}
                    disabled={saving}
                    onValueChange={(unit) =>
                      changeIngredient(row.id, { unit: unit as PegolottiRecipeArchiveUnit })
                    }
                  >
                    <SelectTrigger id={`${row.id}-unit`} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(units).map(([key, label]) => (
                        <SelectItem key={key} value={key}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={t('pegolotti.menu.0fd37f20c0ed', 'Remove ingredient {{value0}}', {
                    value0: index + 1
                  })}
                  disabled={ingredients.length <= 1}
                  onClick={() => setIngredients((rows) => rows.filter(({ id }) => id !== row.id))}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </div>
            </fieldset>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={ingredients.length >= 300}
            onClick={() => setIngredients((rows) => [...rows, newIngredient()])}
          >
            <Plus aria-hidden="true" /> {t('pegolotti.menu.87def720b265', 'Add ingredient')}
          </Button>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-instructions`}>
            {t('pegolotti.menu.0815f0337f9c', 'Preparation steps')}
          </Label>
          <Textarea
            id={`${id}-instructions`}
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
            placeholder={t('pegolotti.menu.6df4e34e230f', 'One step per line')}
          />
        </div>
      </fieldset>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={saving}>
            {t('pegolotti.menu.524639b6db2f', 'Cancel')}
          </Button>
        </DialogClose>
        <Button type="submit" disabled={saving}>
          {saving
            ? t('pegolotti.menu.fac88b922778', 'Creating…')
            : t('pegolotti.menu.3dae3e4e5fd9', 'Create draft')}
        </Button>
      </DialogFooter>
    </form>
  )
}

export function PegolottiCreateRecipeDialog({
  profileId,
  create,
  onCreated,
  imported
}: FormProps): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={imported ? 'outline' : 'default'} size={imported ? 'xs' : 'default'}>
          {!imported && <Plus aria-hidden="true" />}
          {imported
            ? t('pegolotti.menu.c5b18e4221ea', 'Review draft')
            : t('pegolotti.menu.d78cadcbc9a8', 'New sheet')}
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-4 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {imported
              ? t('pegolotti.menu.74345d12df55', 'Review imported sheet')
              : t('pegolotti.menu.b98855d7f4b4', 'New recipe sheet')}
          </DialogTitle>
          <DialogDescription>
            {imported
              ? t(
                  'pegolotti.menu.fc2b7ae2f657',
                  'Source · {{value0}}. Check the proposed values before creating the draft.',
                  { value0: imported.sourceName }
                )
              : t(
                  'pegolotti.menu.cbe79cae89b3',
                  'Unknown quantities can be specified in the sheet.'
                )}
          </DialogDescription>
        </DialogHeader>
        <CreateRecipeForm
          profileId={profileId}
          create={create}
          imported={imported}
          onCreated={(target) => {
            onCreated(target)
            setOpen(false)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
