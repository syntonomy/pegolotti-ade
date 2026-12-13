import type { createEasyCmdCatalogueReader } from './easycmd-catalogue-reader'
import { ConnectorLiveReadBudgetExceeded } from './connector-live-read-budget'

export type ConnectorCatalogueSelection =
  | { scope: 'familles' }
  | { scope: 'sous-familles' | 'articles'; id: string }

export async function readEasyCmdCatalogueSelection(
  catalogue: ReturnType<typeof createEasyCmdCatalogueReader>,
  selection: ConnectorCatalogueSelection,
  assertCurrent: () => void,
  replayAccountKey?: string
) {
  assertCurrent()
  if (selection.scope === 'familles') {
    return catalogue.readFamilies(replayAccountKey)
  }
  if (replayAccountKey !== undefined) {
    const deadline = Date.now() + 30_000
    const families = await catalogue.readFamilies(replayAccountKey)
    assertCurrent()
    if (selection.scope === 'articles' && !families.rows.some(({ id }) => id === selection.id)) {
      for (const [index, family] of families.rows.entries()) {
        assertCurrent()
        if (index >= 200 || Date.now() >= deadline) {
          throw new ConnectorLiveReadBudgetExceeded()
        }
        const subfamilies = await catalogue.readSubfamilies(family.id, replayAccountKey)
        assertCurrent()
        if (subfamilies.rows.some(({ id }) => id === selection.id)) {
          break
        }
      }
    }
  }
  return selection.scope === 'sous-familles'
    ? catalogue.readSubfamilies(selection.id, replayAccountKey)
    : catalogue.readArticles(selection.id, replayAccountKey)
}
