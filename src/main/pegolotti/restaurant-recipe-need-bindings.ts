import { createHash, randomUUID } from 'node:crypto'
import {
  pegolottiRecipeStoreUnit,
  type PegolottiRecipeArchiveDetail,
  type PegolottiRecipeStoreLink,
  type PegolottiRecipeStoreLinkRequest
} from '../../shared/pegolotti-recipe-archive'
import type Database from '../sqlite/sync-database'
import type { RestaurantStore } from './restaurant-store'

type Recipe = Extract<PegolottiRecipeArchiveDetail, { status: 'historical' }>

export function initializeRestaurantRecipeNeedBindings(db: Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS restaurantRecipeNeedBindings (
    archiveBinding TEXT NOT NULL,
    needId TEXT NOT NULL,
    needFingerprint TEXT NOT NULL,
    productId TEXT NOT NULL REFERENCES restaurantProducts(id) ON DELETE CASCADE,
    productUnit TEXT NOT NULL CHECK (productUnit IN ('piece', 'kg', 'l')),
    bindingId TEXT NOT NULL,
    PRIMARY KEY (archiveBinding, needId)
  )`)
}

export class RestaurantRecipeNeedBindings {
  constructor(private readonly withDatabase: <T>(work: (db: Database) => T) => T) {}

  read(archiveBinding: string, recipe: Recipe): PegolottiRecipeStoreLink[] {
    const needles = new Map(
      recipe.ingredients.flatMap(({ needId, needFingerprint }) =>
        needId && needFingerprint ? [[needId, needFingerprint] as const] : []
      )
    )
    return this.withDatabase((db) => {
      const find = db.prepare(`SELECT link.bindingId, product.id, product.name, product.unit
        FROM restaurantRecipeNeedBindings link
        JOIN restaurantProducts product ON product.id = link.productId AND product.unit = link.productUnit
        WHERE link.archiveBinding = ? AND link.needId = ? AND link.needFingerprint = ?`)
      return [...needles].flatMap(([ingredientNeedId, fingerprint]) => {
        const row = find.get(archiveBinding, ingredientNeedId, fingerprint)
        if (
          !row ||
          typeof row.bindingId !== 'string' ||
          typeof row.id !== 'string' ||
          typeof row.name !== 'string' ||
          (row.unit !== 'piece' && row.unit !== 'kg' && row.unit !== 'l')
        ) {
          return []
        }
        const proofDigest = createHash('sha256')
          .update(JSON.stringify([archiveBinding, ingredientNeedId, fingerprint, row]))
          .digest('hex')
        return [
          {
            ingredientNeedId,
            productId: row.id,
            productName: row.name,
            unit: row.unit,
            proofDigest
          }
        ]
      })
    })
  }

  bind(
    archiveBinding: string,
    recipe: Recipe,
    { ingredientId, productId, expectedLinkProof }: PegolottiRecipeStoreLinkRequest,
    store: Pick<RestaurantStore, 'product'>,
    assertCurrent: () => void
  ): PegolottiRecipeStoreLink[] {
    const line = recipe.ingredients.find(({ id }) => id === ingredientId)
    if (
      !line?.needId ||
      !line.needFingerprint ||
      line.optional ||
      recipe.kind !== 'recipe' ||
      recipe.recipeStatus !== 'confirmed'
    ) {
      throw new Error('Cet ingrédient ne peut pas être associé depuis cette fiche.')
    }
    const { needId, needFingerprint } = line
    const current = this.read(archiveBinding, recipe).find(
      ({ ingredientNeedId }) => ingredientNeedId === needId
    )
    if ((current?.proofDigest ?? null) !== expectedLinkProof) {
      throw new Error('Cette association a changé. Relis la fiche avant de choisir un article.')
    }
    const product = store.product(productId)?.product
    if (
      !product ||
      recipe.ingredients.some(
        ({ needId: id, unit }) => id === needId && pegolottiRecipeStoreUnit(unit) !== product.unit
      )
    ) {
      throw new Error('Choisis un article du magasin dans la même unité que l’ingrédient.')
    }
    assertCurrent()
    if (current?.productId !== product.id) {
      this.withDatabase((db) =>
        db
          .prepare(`INSERT INTO restaurantRecipeNeedBindings
          (archiveBinding, needId, needFingerprint, productId, productUnit, bindingId) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT (archiveBinding, needId) DO UPDATE SET needFingerprint=excluded.needFingerprint,
          productId=excluded.productId, productUnit=excluded.productUnit, bindingId=excluded.bindingId`)
          .run(archiveBinding, needId, needFingerprint, product.id, product.unit, randomUUID())
      )
    }
    return this.read(archiveBinding, recipe)
  }
}
