import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'

const fixture = JSON.parse(
  await readFile(new URL('./store-publication-fixture.json', import.meta.url), 'utf8')
)

export async function seedPublicationBusiness(page, locale, importFile) {
  assert.equal(fixture.fictitiousData, true)
  const ids = Array.from({ length: 32 }, () => randomUUID())
  const seed = await page.evaluate(
    async ({ fixture, locale, ids }) => {
      const api = window.api.pegolotti
      const { activeProfileId: profileId } = await window.api.orcaProfiles.list()
      const before = await api.snapshot()
      if (before.invoices.length || before.suppliers.length) {
        throw new Error('Supplier data already exists in the fresh publication profile')
      }
      if ((await api.restaurantStore.listProducts()).length) {
        throw new Error('Products already exist in the fresh publication profile')
      }
      const previousRecipes = await api.recipeArchive.recipes({ profileId, limit: 50 })
      if (previousRecipes.status !== 'historical' || previousRecipes.total !== 0) {
        throw new Error('The publication profile is not an empty, readable recipe archive')
      }
      const products = {}
      const observations = []
      const occurredAt = new Date().toISOString()
      for (const product of fixture.products) {
        const saved = await api.restaurantStore.createProduct({
          name: product.name[locale],
          unit: product.unit
        })
        products[product.key] = saved
        const inventory = await api.commercialModules.readInventory(profileId, saved.id)
        if (inventory.revision !== 0 || inventory.balance.status !== 'no_inventory') {
          throw new Error('A new publication product unexpectedly owns an inventory')
        }
        await api.commercialModules.recordInventory(profileId, {
          productId: saved.id,
          identity: inventory.identity,
          expectedRevision: inventory.revision,
          commandId: ids.shift(),
          quantity: product.quantity,
          unit: product.unit,
          occurredAt,
          confirmedByUser: true,
          attestation:
            locale === 'fr-FR'
              ? 'Comptage fictif — dossier de publication Pegolotti'
              : 'Fictional count — Pegolotti publication preparation'
        })
        const verified = await api.commercialModules.readInventory(profileId, saved.id)
        if (verified.balance.status !== 'known' || verified.balance.quantity !== product.quantity) {
          throw new Error('The public inventory API did not preserve the fictional count')
        }
        observations.push({ productId: saved.id, quantity: verified.balance.quantity })
      }
      const stock = await api.commercialModules.read(profileId, 'stocks')
      await api.commercialModules.saveStorageZones(profileId, {
        expectedRevision: stock.stock?.revision ?? 0,
        commandId: ids.shift(),
        zones: fixture.zones.map(({ key, name, ...zone }) => ({
          ...zone,
          id: key,
          name: name[locale]
        }))
      })
      const recipes = []
      for (const recipe of fixture.recipes) {
        let detail = await api.recipeArchive.create({
          profileId,
          commandId: ids.shift(),
          name: recipe.name[locale],
          portions: recipe.portions,
          ingredients: recipe.ingredients.map(({ product, quantity, unit }) => ({
            name: products[product].name,
            quantity,
            unit
          })),
          instructions: recipe.instructions[locale]
        })
        if (detail.status !== 'historical') {
          throw new Error('The recipe could not be created')
        }
        detail = await api.recipeArchive.saveEdit({
          profileId,
          target: detail.target,
          expectedRevision: detail.editRevision ?? 0,
          kind: 'confirm'
        })
        detail = await api.recipeArchive.detail({ profileId, ...detail.target })
        if (
          detail.status !== 'historical' ||
          detail.kind !== 'recipe' ||
          detail.recipeStatus !== 'confirmed'
        ) {
          throw new Error('The fictional recipe could not be confirmed')
        }
        for (const ingredient of detail.ingredients) {
          if (!ingredient.needId || !ingredient.needFingerprint || ingredient.optional) {
            throw new Error('The confirmed fictional ingredient cannot be bound to the store')
          }
          const product = Object.values(products).find(
            (item) => item.name === ingredient.referenceName
          )
          if (!product) {
            throw new Error('A fictional ingredient has no declared store product')
          }
          const links = await api.recipeArchive.bindIngredient({
            profileId,
            target: detail.target,
            ingredientId: ingredient.id,
            productId: product.id,
            expectedLinkProof:
              detail.storeLinks?.find((link) => link.ingredientNeedId === ingredient.needId)
                ?.proofDigest ?? null
          })
          if (
            !links.some(
              (link) =>
                link.ingredientNeedId === ingredient.needId &&
                link.productId === product.id &&
                link.unit === product.unit
            )
          ) {
            throw new Error('The confirmed fictional ingredient was not bound to its store product')
          }
        }
        detail = await api.recipeArchive.detail({ profileId, ...detail.target })
        if (detail.status !== 'historical' || detail.recipeStatus !== 'confirmed') {
          throw new Error('The saved recipe is unreadable')
        }
        recipes.push({ name: detail.name, target: detail.target, status: detail.recipeStatus })
      }
      return { profileId, products: Object.values(products), observations, recipes }
    },
    { fixture, locale, ids }
  )
  if (importFile) {
    const bytes = await readFile(importFile)
    assert(bytes.subarray(0, 5).equals(Buffer.from('%PDF-')))
    const result = await page.evaluate(
      (input) => window.api.pegolotti.recipeArchive.stageImport(input),
      {
        profileId: seed.profileId,
        name: basename(importFile),
        format: 'pdf',
        pages: 1,
        contentBase64: bytes.toString('base64')
      }
    )
    assert(result.importId, 'The public API did not stage the fictional one-page PDF')
    seed.recipeImport = {
      importId: result.importId,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      scope: 'Public archive API; no file picker and no AI extraction'
    }
  }
  return seed
}

export async function qualifyPublicationCsv(page, profileId) {
  return page.evaluate(async (profileId) => {
    const api = window.api.pegolotti.posSandbox
    const snapshot = await api.read({ profileId })
    const day = new Date().toISOString().slice(0, 10)
    const report = await api.report({ profileId, filters: { from: day, to: day } })
    const file = await api.exportCsv({
      profileId,
      filters: report.filters,
      expectedRevision: snapshot.revision
    })
    if (file.status !== 'ready' || !file.csv.length) {
      throw new Error('The public sandbox report could not generate its CSV')
    }
    return {
      csv: file.csv,
      scope: 'Public CSV generation only; no native save dialog or simulated sale',
      ticketCount: report.ticketCount
    }
  }, profileId)
}
