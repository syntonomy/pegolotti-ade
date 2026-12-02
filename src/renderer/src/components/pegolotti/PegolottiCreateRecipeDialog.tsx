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
    try {
      const detail = await create(request.data)
      if (detail.status !== 'historical') {
        throw new Error('La fiche est indisponible.')
      }
      if (mounted.current) {
        onCreated(detail.target)
      }
    } catch {
      if (mounted.current) {
        setError('La fiche n’a pas pu être créée. Réessaie depuis Recettes.')
      }
    } finally {
      if (mounted.current) {
        setSaving(false)
      }
    }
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
      <fieldset disabled={saving} className="min-h-0 space-y-4 overflow-y-auto px-1 py-1">
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_9rem]">
          <div className="space-y-1">
            <Label htmlFor={`${id}-name`}>Nom de la fiche</Label>
            <Input
              id={`${id}-name`}
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              maxLength={240}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${id}-portions`}>Portions de départ</Label>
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
              <legend className="px-1 text-sm font-medium">Ingrédient {index + 1}</legend>
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[minmax(0,1fr)_6rem_7rem_auto]">
                <div className="col-span-full space-y-1 sm:col-span-1">
                  <Label htmlFor={`${row.id}-name`}>Nom</Label>
                  <Input
                    id={`${row.id}-name`}
                    value={row.name}
                    onChange={(event) => changeIngredient(row.id, { name: event.target.value })}
                    required
                    maxLength={240}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`${row.id}-quantity`}>Quantité</Label>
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
                  <Label htmlFor={`${row.id}-unit`}>Unité</Label>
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
                  aria-label={`Retirer l’ingrédient ${index + 1}`}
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
            <Plus aria-hidden="true" /> Ajouter un ingrédient
          </Button>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-instructions`}>Étapes de préparation</Label>
          <Textarea
            id={`${id}-instructions`}
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
            placeholder="Une étape par ligne"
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
            Annuler
          </Button>
        </DialogClose>
        <Button type="submit" disabled={saving}>
          {saving ? 'Création…' : 'Créer le brouillon'}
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
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={imported ? 'outline' : 'default'} size={imported ? 'xs' : 'default'}>
          {!imported && <Plus aria-hidden="true" />}
          {imported ? 'Relire le brouillon' : 'Nouvelle fiche'}
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-4 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {imported ? 'Relire la fiche importée' : 'Nouvelle fiche technique'}
          </DialogTitle>
          <DialogDescription>
            {imported
              ? `Source · ${imported.sourceName}. Vérifie les valeurs proposées avant de créer le brouillon.`
              : 'Les quantités inconnues pourront être précisées dans la fiche.'}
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
