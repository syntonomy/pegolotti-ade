import { createHash } from 'node:crypto'
import type Database from '../sqlite/sync-database'
import type {
  PegolottiCreateRecipe,
  PegolottiRecipeArchiveDetail,
  PegolottiRecipeArchiveProvenance,
  PegolottiRecipeArchiveTarget,
  PegolottiRecipeEdit
} from '../../shared/pegolotti-recipe-archive'
import type {
  PegolottiRecipeImportInput,
  PegolottiRecipeImportSource
} from '../../shared/pegolotti-recipe-import'
import { recipeConfirmationIssues } from './gpt-recipe-need-preview'
import {
  initializeRestaurantRecipeImports,
  readRecipeImport,
  stageRecipeImport
} from './restaurant-recipe-imports'

type Recipe = Extract<PegolottiRecipeArchiveDetail, { status: 'historical' }>
type IngredientEdit = Pick<
  Extract<PegolottiRecipeEdit, { kind: 'ingredient' }>,
  'quantity' | 'unit'
> & { at: string }
type Edits = {
  localRecipe?: { original: Recipe; creationDigest: string }
  portions?: { quantity: number; at: string }
  ingredients: Record<string, IngredientEdit>
  confirmedAt?: string
}

import { localRecipeBinding } from './restaurant-recipe-identity'
export { localRecipeBinding } from './restaurant-recipe-identity'

export function initializeRestaurantRecipeEdits(db: Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS restaurantRecipeEdits (
    archiveBinding TEXT NOT NULL,
    manifestDigest TEXT NOT NULL,
    archiveRevision INTEGER NOT NULL,
    recipeId TEXT NOT NULL,
    editRevision INTEGER NOT NULL,
    document TEXT NOT NULL,
    PRIMARY KEY (archiveBinding, manifestDigest, archiveRevision, recipeId)
  )`)
  initializeRestaurantRecipeImports(db)
}

const key = (archiveBinding: string, { target }: Recipe) =>
  [archiveBinding, target.manifestDigest, target.revision, target.recipeId] as const

function readRecipeDocument(
  db: Database,
  identity: readonly [string, string, number, string]
): { revision: number; edits: Edits } {
  const row = db
    .prepare(`SELECT editRevision, document FROM restaurantRecipeEdits
    WHERE archiveBinding = ? AND manifestDigest = ? AND archiveRevision = ? AND recipeId = ?`)
    .get(...identity)
  return {
    revision: Number(row?.editRevision ?? 0),
    edits:
      typeof row?.document === 'string' ? (JSON.parse(row.document) as Edits) : { ingredients: {} }
  }
}

function readEdits(db: Database, archiveBinding: string, recipe: Recipe) {
  return readRecipeDocument(db, key(archiveBinding, recipe))
}

function confirmed(at: string): PegolottiRecipeArchiveProvenance[string] {
  return { status: 'confirmed', actor: 'user', updatedAt: at, sources: [] }
}

function applyEdits(recipe: Recipe, { revision, edits }: ReturnType<typeof readEdits>): Recipe {
  if (revision === 0) {
    return recipe
  }
  return {
    ...recipe,
    editRevision: revision,
    ...(edits.confirmedAt && {
      recipeStatus: 'confirmed' as const,
      localConfirmationAt: edits.confirmedAt
    }),
    ...(edits.portions && {
      declaredPortions: edits.portions.quantity,
      provenance: {
        ...recipe.provenance,
        ...(recipe.provenance.portions && {
          archivePortions: recipe.provenance.archivePortions ?? recipe.provenance.portions
        }),
        portions: confirmed(edits.portions.at)
      }
    }),
    ingredients: recipe.ingredients.map((line) => {
      const edit = Object.hasOwn(edits.ingredients, line.id) ? edits.ingredients[line.id] : null
      if (!edit) {
        return line
      }
      return {
        ...line,
        quantity: edit.quantity,
        unit: edit.unit,
        quantitySuggestion: undefined,
        provenance: {
          ...line.provenance,
          ...(line.provenance.quantity && {
            archiveQuantity: line.provenance.archiveQuantity ?? line.provenance.quantity
          }),
          quantity: confirmed(edit.at),
          unit: confirmed(edit.at)
        }
      }
    })
  }
}

export class RestaurantRecipeEdits {
  constructor(private readonly withDatabase: <T>(work: (db: Database) => T) => T) {}

  stageImport(
    input: PegolottiRecipeImportInput,
    assertCurrent: () => void
  ): PegolottiRecipeImportSource {
    return this.withDatabase((db) => {
      assertCurrent()
      return stageRecipeImport(db, input)
    })
  }

  importSource(importId: string): PegolottiRecipeImportSource | null {
    return this.withDatabase((db) => readRecipeImport(db, importId))
  }

  create(input: PegolottiCreateRecipe, assertCurrent: () => void): Recipe {
    const { commandId, name, portions, ingredients, instructions, importId } = input
    const target = { manifestDigest: localRecipeBinding, revision: 0, recipeId: commandId }
    const at = new Date().toISOString()
    const creationDigest = createHash('sha256')
      .update(
        JSON.stringify([name, portions, ingredients, instructions, ...(importId ? [importId] : [])])
      )
      .digest('hex')
    const original: Recipe = {
      target,
      origin: 'local',
      status: 'historical',
      recipeStatus: 'draft',
      kind: 'recipe',
      name,
      declaredPortions: portions,
      outputQuantity: null,
      outputUnit: 'unknown',
      updatedAt: at,
      capturedAt: at,
      menuItemId: null,
      generationVersion: null,
      description: '',
      instructions,
      ingredients: ingredients.map(({ name: referenceName, quantity, unit }, index) => {
        const id = `${commandId}:${index}`
        return {
          id,
          needId: id,
          needFingerprint: createHash('sha256').update(id).digest('hex'),
          preparationId: null,
          referenceName,
          quantity,
          unit,
          lossPercent: 0,
          optional: false,
          provenance: {
            ...(quantity !== null && { quantity: confirmed(at) }),
            ...(unit !== 'unknown' && { unit: confirmed(at) })
          }
        }
      }),
      provenance: portions === null ? {} : { portions: confirmed(at) },
      sources: [],
      missingSourceIds: [],
      costStatus: 'not_requested'
    }
    return this.withDatabase((db) => {
      const identity = key(localRecipeBinding, original)
      assertCurrent()
      if (importId) {
        const source = readRecipeImport(db, importId)
        if (!source) {
          throw new Error('La pièce originale est indisponible dans ce profil.')
        }
        original.sources.push({
          id: importId,
          name: source.name,
          kind: 'manual',
          createdAt: at,
          hasAttachmentReference: true,
          localImport: { format: source.format, pages: source.pages }
        })
      }
      db.prepare(`INSERT OR IGNORE INTO restaurantRecipeEdits
        (archiveBinding, manifestDigest, archiveRevision, recipeId, editRevision, document)
        VALUES (?, ?, ?, ?, 0, ?)`).run(
        ...identity,
        JSON.stringify({ localRecipe: { original, creationDigest }, ingredients: {} })
      )
      const current = readRecipeDocument(db, identity)
      if (current.edits.localRecipe?.creationDigest !== creationDigest) {
        throw new Error('La création correspond déjà à une autre fiche.')
      }
      return applyEdits(current.edits.localRecipe.original, current)
    })
  }

  local(target: PegolottiRecipeArchiveTarget): { original: Recipe; recipe: Recipe } | null {
    const current = this.withDatabase((db) =>
      readRecipeDocument(db, [
        localRecipeBinding,
        target.manifestDigest,
        target.revision,
        target.recipeId
      ])
    )
    const original = current.edits.localRecipe?.original
    return original ? { original, recipe: applyEdits(original, current) } : null
  }

  localRecipes(): Recipe[] {
    return this.withDatabase((db) =>
      db
        .prepare(`SELECT editRevision, document FROM restaurantRecipeEdits
        WHERE archiveBinding = ? ORDER BY rowid DESC`)
        .all(localRecipeBinding)
        .flatMap((row) => {
          const edits = JSON.parse(String(row.document)) as Edits
          return edits.localRecipe
            ? [
                applyEdits(edits.localRecipe.original, {
                  revision: Number(row.editRevision),
                  edits
                })
              ]
            : []
        })
    )
  }

  read(archiveBinding: string, recipe: Recipe): Recipe {
    return this.withDatabase((db) => applyEdits(recipe, readEdits(db, archiveBinding, recipe)))
  }

  save(
    archiveBinding: string,
    recipe: Recipe,
    input: PegolottiRecipeEdit,
    assertCurrent: () => void
  ): Recipe {
    if (recipe.kind !== 'recipe') {
      throw new Error('Les quantités de cette fiche ne peuvent pas être modifiées.')
    }
    const at = new Date().toISOString()
    return this.withDatabase((db) => {
      db.exec('BEGIN IMMEDIATE')
      try {
        const current = readEdits(db, archiveBinding, recipe)
        if (current.revision !== input.expectedRevision) {
          throw new Error('La fiche a changé. Relis-la avant de confirmer.')
        }
        if (input.kind === 'confirm') {
          if (
            recipe.recipeStatus !== 'draft' ||
            current.edits.confirmedAt ||
            recipeConfirmationIssues(applyEdits(recipe, current)).length > 0
          ) {
            throw new Error('Les informations de cette fiche ne permettent pas sa confirmation.')
          }
          current.edits.confirmedAt = at
        } else if (input.kind === 'portions') {
          current.edits.portions = { quantity: input.portions, at }
          delete current.edits.confirmedAt
        } else {
          const line = applyEdits(recipe, current).ingredients.find(
            ({ id }) => id === input.ingredientId
          )
          if (!line || (line.unit !== 'unknown' && line.unit !== input.unit)) {
            throw new Error('La ligne ou son unité a changé. Relis la fiche avant de confirmer.')
          }
          const { quantity, unit } = input
          current.edits.ingredients = {
            ...current.edits.ingredients,
            [line.id]: { quantity, unit, at }
          }
          delete current.edits.confirmedAt
        }
        assertCurrent()
        current.revision++
        db.prepare(`INSERT INTO restaurantRecipeEdits
          (archiveBinding, manifestDigest, archiveRevision, recipeId, editRevision, document)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT (archiveBinding, manifestDigest, archiveRevision, recipeId)
          DO UPDATE SET editRevision = excluded.editRevision, document = excluded.document`).run(
          ...key(archiveBinding, recipe),
          current.revision,
          JSON.stringify(current.edits)
        )
        db.exec('COMMIT')
        return applyEdits(recipe, current)
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    })
  }
}
