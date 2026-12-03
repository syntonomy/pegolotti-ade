import { createHash } from 'node:crypto'
import type { PegolottiBasketInput } from '../../shared/pegolotti-basket'
import { PegolottiBasketCalculationError } from './basket-draft-validation'
import { PegolottiBasketInputSchema } from './plan-basket'

export type SavedBasketDraft = { draft: PegolottiBasketInput; revision: string }

export function versionedBasketDraft(input: unknown): SavedBasketDraft {
  const parsed = PegolottiBasketInputSchema.safeParse(input)
  if (!parsed.success) {
    throw new PegolottiBasketCalculationError('Vérifie les quantités de la préparation.')
  }
  return {
    draft: parsed.data,
    revision: createHash('sha256').update(JSON.stringify(parsed.data)).digest('hex')
  }
}

export function requireBasketDraftRevision(expected: string, saved: SavedBasketDraft): void {
  if (expected !== saved.revision) {
    throw new PegolottiBasketCalculationError(
      'Cette préparation a changé. Relis le brouillon enregistré.'
    )
  }
}
