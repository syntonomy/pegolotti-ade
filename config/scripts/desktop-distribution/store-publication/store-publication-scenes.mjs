import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { assertPublicationHidden } from './store-publication-runtime.mjs'

const plan = JSON.parse(
  await readFile(
    new URL('../../../../resources/pegolotti/store-publication/screenshots.json', import.meta.url),
    'utf8'
  )
)
const pages = {
  factures: { label: /^(?:Factures|Invoices)$/i, heading: /^(?:Factures|Invoices)$/i },
  catalogue: { label: /^Catalogue$/i, heading: /^Catalogue$/i },
  magasin: { label: /^(?:Mon magasin|My store)$/i, heading: /^(?:Mon magasin|My store)$/i },
  stocks: { label: /^Stocks$/i, heading: /^Stocks$/i },
  recettes: {
    label: /^(?:Carte et recettes|Menu and recipes)$/i,
    heading: /^(?:Carte et recettes|Menu and recipes)$/i
  }
}

export async function publicationSceneEvidence(page) {
  return page.evaluate(async () => {
    const api = window.api.pegolotti
    const { activeProfileId: profileId } = await window.api.orcaProfiles.list()
    const snapshot = await api.snapshot()
    const products = await api.restaurantStore.listProducts()
    const recipes = await api.recipeArchive.recipes({ profileId, limit: 50 })
    const stocks = await api.commercialModules.read(profileId, 'stocks')
    const catalogue = []
    for (const supplier of await api.supplierDirectory()) {
      const page = await api.catalogueProducts(supplier.id, { query: '', offset: 0, limit: 30 })
      if (page.products.length) {
        catalogue.push({ supplierId: supplier.id, products: page.products })
      }
    }
    return {
      profileId,
      factures: snapshot.invoices.filter(
        (invoice) =>
          invoice.source === 'manual' &&
          invoice.number &&
          invoice.issuedOn &&
          invoice.totalCents !== null &&
          ['complete', 'partial'].includes(invoice.analysisStatus)
      ),
      catalogue,
      magasin: products,
      stocks: stocks.physicalStock?.filter((item) => item.status === 'known') ?? [],
      capacities: stocks.stock?.settings.zones ?? [],
      recettes: recipes.status === 'historical' ? recipes.items : []
    }
  })
}

async function settledSurface(page, heading) {
  await page.getByRole('main').getByRole('heading', { name: heading, level: 1 }).waitFor()
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  assert.equal(await page.getByRole('alert').count(), 0, 'An application error is visible')
  assert.equal(await page.locator('[data-sonner-toast][data-type="error"]').count(), 0)
}

export function publicationScreenshotPng(buffer, expectedPixels) {
  const png = PNG.sync.read(buffer)
  assert.deepEqual([png.width, png.height], expectedPixels)
  for (let index = 3; index < png.data.length; index += 4) {
    assert.equal(png.data[index], 255, 'Store screenshots must be opaque')
  }
  return PNG.sync.write(png, { colorType: 2, inputColorType: 6, bitDepth: 8 })
}

async function capture(application, page, path, expectedPixels) {
  await assertPublicationHidden(application)
  const buffer = publicationScreenshotPng(
    await page.screenshot({ fullPage: false, animations: 'disabled' }),
    expectedPixels
  )
  await writeFile(path, buffer, { mode: 0o600 })
  return { path, sha256: createHash('sha256').update(buffer).digest('hex') }
}

export async function capturePublicationScenes(application, page, spec, locale, directory) {
  const platform = spec.channel === 'mac-app-store' ? 'macos' : 'windows'
  const expectedPixels = platform === 'macos' ? [2880, 1800] : [1920, 1080]
  const facts = await publicationSceneEvidence(page)
  const assets = []
  const supplemental = []
  const pending = [
    {
      sceneId: 'assistant',
      reason: 'Requires a genuine provider response; owned by the assistant qualification flow'
    }
  ]
  const navigation = page.getByRole('navigation', {
    name: /^(?:Navigation Pegolotti|Pegolotti navigation)$/i
  })
  await navigation.waitFor()
  await navigation
    .getByRole('button', {
      name: locale === 'fr-FR' ? 'Paramètres' : 'Settings',
      exact: true
    })
    .waitFor()
  if (locale === 'en-US') {
    assert.equal(
      await navigation.getByRole('button', { name: 'Mon magasin', exact: true }).count(),
      0,
      'French business navigation cannot be labeled as an English screenshot'
    )
  }
  for (const scene of plan.scenes.filter((scene) => scene.id in pages)) {
    if (!facts[scene.id].length) {
      pending.push({
        sceneId: scene.id,
        reason: 'No authentic populated business records in this fictional profile'
      })
      continue
    }
    const route = pages[scene.id]
    const button = navigation.getByRole('button', { name: route.label, exact: true })
    await button.click()
    if (scene.id === 'catalogue') {
      await page.evaluate((supplierId) => {
        const unhandled = window.dispatchEvent(
          new CustomEvent('pegolotti:navigation-request', {
            detail: { destination: 'catalogue', supplierId },
            cancelable: true
          })
        )
        if (unhandled) {
          throw new Error('The public catalogue navigation request was not handled')
        }
      }, facts.catalogue[0].supplierId)
    }
    await settledSurface(page, route.heading)
    if (scene.id === 'recettes') {
      await page.getByRole('tab', { name: /^(?:Fiches techniques|Recipe sheets)$/i }).click()
    }
    if (scene.id === 'magasin') {
      await page
        .getByRole('main')
        .getByText(facts.magasin[0].name, { exact: true })
        .first()
        .waitFor()
    }
    if (scene.id === 'stocks') {
      await page
        .getByRole('main')
        .getByText(facts.stocks[0].name, { exact: true })
        .first()
        .waitFor()
    }
    if (scene.id === 'recettes') {
      await page
        .getByRole('main')
        .getByText(facts.recettes[0].name, { exact: true })
        .first()
        .waitFor()
    }
    if (scene.id === 'catalogue') {
      await page
        .getByRole('main')
        .getByText(facts.catalogue[0].products[0].name, { exact: true })
        .first()
        .waitFor()
    }
    await settledSurface(page, route.heading)
    const file = await capture(application, page, join(directory, scene.fileName), expectedPixels)
    assets.push({
      ...file,
      sceneId: scene.id,
      channel: spec.channel,
      version: spec.version,
      sourceCommit: spec.sourceCommit,
      locale,
      os: platform === 'macos' ? 'macOS' : 'Windows',
      captureMode: 'hidden-electron-cdp',
      reviewed: false,
      fictitiousData: true,
      runtimeKind: spec.runtimeKind,
      packageQualified: false
    })
    if (scene.id === 'stocks' && facts.capacities.length) {
      await page.getByRole('tab', { name: /^(?:Capacités|Capacities)$/i }).click()
      await page.getByRole('main').getByText(facts.capacities[0].name, { exact: true }).waitFor()
      supplemental.push({
        ...(await capture(
          application,
          page,
          join(directory, '05b-capacities.png'),
          expectedPixels
        )),
        purpose: 'Storage-capacity qualification; additional image outside the editorial manifest'
      })
    }
  }
  return { assets, supplemental, pending, facts }
}
