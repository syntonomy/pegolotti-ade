// Render Pegolotti screens from a seeded demo profile in a hidden app with every remote host unresolvable.

import { expect, test, type Locator, type Page } from '@stablyai/playwright-test'
import { DEFAULT_LOCAL_ORCA_PROFILE_ID } from '../../../src/shared/orca-profiles/orca-profiles'
import {
  PEGOLOTTI_NAVIGATION_REQUEST,
  type PegolottiNavigationRequest
} from '../../../src/renderer/src/app-shell/pegolotti-navigation-intent'
import { createRestartSession } from '../desktop/electron-fixtures/orca-restart'
import { seedPegolottiDemoProfile } from './pegolotti-demo-profile'

// The access setup dialog stays open without a signed-in AI account, so pages are opened like the assistant does.
async function expectPegolottiPage(
  page: Page,
  detail: PegolottiNavigationRequest,
  title: string,
  assertScreen: (screen: Locator) => Promise<void>
): Promise<void> {
  // The innermost page landmark comes last in document order.
  const screen = page.locator('main', { has: page.locator('h1', { hasText: title }) }).last()
  // Startup can still restore its first screen after a request, so ask again until the page holds.
  await expect(async () => {
    await page.evaluate(
      ({ type, detail }) =>
        window.dispatchEvent(new CustomEvent(type, { detail, cancelable: true })),
      { type: PEGOLOTTI_NAVIGATION_REQUEST, detail }
    )
    await assertScreen(screen)
  }).toPass({ timeout: 60_000 })
}

test('renders the overview, the store and a supplier sheet from a demo profile', async (// oxlint-disable-next-line no-empty-pattern -- this test owns its Electron launch.
{}, testInfo) => {
  const session = createRestartSession(testInfo, { ORCA_E2E_DISABLE_SUPPLIER_KEEP_ALIVE: '1' })
  const supplierId = seedPegolottiDemoProfile(session.userDataDir)
  const { app, page } = await session.launch({
    extraArgs: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']
  })
  const timeout = 5_000
  try {
    await expectPegolottiPage(
      page,
      { destination: 'overview' },
      'Vue d’ensemble',
      async (screen) => {
        const waiting = screen.locator('section[aria-label="Ce qu’on attend de vous"]')
        await expect(waiting).toContainText('Connexion fournisseur à vérifier', { timeout })
        await expect(waiting).toContainText('Grossiste Démo · Connexion', { timeout })
        const blocked = screen.locator('section[aria-label="Ce qui bloque ou se relance"]')
        await expect(blocked).toContainText('Service fournisseur temporairement indisponible', {
          timeout
        })
        await expect(blocked).toContainText('Grossiste Démo · Catalogue', { timeout })
        const collections = screen.locator('section[aria-label="Relevés fournisseurs"]')
        await expect(collections).toContainText('Grossiste Démo', { timeout })
        await expect(collections).toContainText('Dernier relevé interrompu', { timeout })
      }
    )

    await expectPegolottiPage(page, { destination: 'store' }, 'Mon magasin', async (screen) => {
      await expect(screen).toContainText('2 articles', { timeout })
      await expect(screen.getByText('Farine T55', { exact: true })).toBeVisible({ timeout })
      await expect(screen.getByText('Huile de tournesol', { exact: true })).toBeVisible({ timeout })
    })

    await expectPegolottiPage(
      page,
      {
        destination: 'suppliers',
        supplierId,
        importsFocus: { profileId: DEFAULT_LOCAL_ORCA_PROFILE_ID }
      },
      'Fournisseurs',
      async (screen) => {
        await expect(screen).toContainText('Connexion requise', { timeout })
        await expect(screen).toContainText('1 commande enregistrée', { timeout })
        await expect(screen).toContainText('Interrompu', { timeout })
      }
    )
  } finally {
    await session.dispose(app)
  }
})
