import { afterAll, beforeAll } from 'vitest'
import { i18n } from '@/i18n/i18n'
import frenchCatalog from '@/i18n/locales/fr.json'
import { desktopProductCatalog } from '../../../../shared/i18n/desktop-product-copy'

async function activateFrenchPegolottiUi(): Promise<() => Promise<void>> {
  const previous = i18n.language
  i18n.addResourceBundle('fr', 'translation', desktopProductCatalog(frenchCatalog, 'fr'))
  await i18n.changeLanguage('fr')
  return async () => {
    await i18n.changeLanguage(previous)
  }
}

export function installFrenchPegolottiUi(): void {
  let restore: () => Promise<void>
  beforeAll(async () => {
    restore = await activateFrenchPegolottiUi()
  })
  afterAll(() => restore())
}

export async function withFrenchPegolottiUi<T>(action: () => Promise<T>): Promise<T> {
  const restore = await activateFrenchPegolottiUi()
  try {
    return await action()
  } finally {
    await restore()
  }
}
