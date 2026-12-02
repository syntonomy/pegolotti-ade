import { createHash } from 'node:crypto'
import {
  PEGOLOTTI_RECIPE_IMPORT_MAX_BYTES,
  type PegolottiRecipeImportInput,
  type PegolottiRecipeImportSource
} from '../../shared/pegolotti-recipe-import'
import type Database from '../sqlite/sync-database'

export function initializeRestaurantRecipeImports(db: Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS restaurantRecipeImports (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    format TEXT NOT NULL,
    pages INTEGER NOT NULL,
    content BLOB NOT NULL
  )`)
}

export function readRecipeImport(
  db: Database,
  importId: string
): PegolottiRecipeImportSource | null {
  const source = db
    .prepare('SELECT name, format, pages FROM restaurantRecipeImports WHERE id = ?')
    .get(importId)
  return typeof source?.name === 'string' &&
    (source.format === 'pdf' || source.format === 'png') &&
    typeof source.pages === 'number'
    ? { importId, name: source.name, format: source.format, pages: source.pages }
    : null
}

export function stageRecipeImport(
  db: Database,
  input: PegolottiRecipeImportInput
): PegolottiRecipeImportSource {
  const { name, format, pages, contentBase64 } = input
  const content = Buffer.from(contentBase64, 'base64')
  const signature = format === 'pdf' ? Buffer.from('%PDF-') : Buffer.from('89504e470d0a1a0a', 'hex')
  if (
    !content.subarray(0, signature.length).equals(signature) ||
    content.byteLength > PEGOLOTTI_RECIPE_IMPORT_MAX_BYTES ||
    content.toString('base64') !== contentBase64
  ) {
    throw new Error('Ouvre un document PDF ou PNG valide.')
  }
  const importId = createHash('sha256').update(content).digest('hex')
  db.prepare(`INSERT OR IGNORE INTO restaurantRecipeImports (id, name, format, pages, content)
    VALUES (?, ?, ?, ?, ?)`).run(importId, name, format, pages, content)
  const source = readRecipeImport(db, importId)
  if (!source || source.pages !== pages || source.format !== format) {
    throw new Error('La pièce originale ne correspond plus à cet import.')
  }
  return source
}
