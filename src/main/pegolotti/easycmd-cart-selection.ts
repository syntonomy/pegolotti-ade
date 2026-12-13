import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { writeFileAtomicallyAsync } from '../filesystem/atomic-file-publication'
import { getOrcaProfileDirectory } from '../orca-profiles/profile-storage-paths'

function validDraftId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[1-9]\d{0,15}$/.test(value) &&
    Number.isSafeInteger(Number(value))
  )
}

export function createEasyCmdCartSelection(profileId: string, supplierId: PegolottiLiveSupplierId) {
  if (!profileId.trim() || !supplierId.trim()) {
    throw new Error('Le profil et le fournisseur du panier Easy CMD sont requis.')
  }
  const directory = join(
    getOrcaProfileDirectory(profileId),
    'pegolotti-ade',
    'easycmd-cart-selections'
  )
  const selectionPath = (accountKey: string) => {
    if (!accountKey.trim()) {
      throw new Error('Le compte du panier Easy CMD doit être vérifié.')
    }
    const key = createHash('sha256')
      .update(JSON.stringify([profileId, supplierId, accountKey]))
      .digest('hex')
    return join(directory, `${key}.json`)
  }
  const writeSelection = async (
    accountKey: string,
    selection: string | null | { creating: true }
  ): Promise<void> => {
    const path = selectionPath(accountKey)
    await mkdir(directory, { recursive: true, mode: 0o700 })
    await writeFileAtomicallyAsync(path, JSON.stringify(selection), { mode: 0o600 })
  }
  return {
    async read(accountKey: string): Promise<string | null> {
      const path = selectionPath(accountKey)
      let contents: string
      try {
        contents = await readFile(path, 'utf8')
      } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
          return null
        }
        throw error
      }
      const draftId: unknown = JSON.parse(contents)
      if (
        draftId !== null &&
        typeof draftId === 'object' &&
        'creating' in draftId &&
        draftId.creating === true &&
        Object.keys(draftId).length === 1
      ) {
        throw new Error(
          'La création du brouillon Easy CMD est incertaine. Vérifie les commandes en attente sur le portail avant de réessayer.'
        )
      }
      if (draftId !== null && !validDraftId(draftId)) {
        throw new Error('Le brouillon de panier Easy CMD enregistré est illisible.')
      }
      return draftId
    },
    async markCreating(accountKey: string): Promise<void> {
      await writeSelection(accountKey, { creating: true })
    },
    async save(accountKey: string, draftId: string | null): Promise<void> {
      if (draftId !== null && !validDraftId(draftId)) {
        throw new Error('Le brouillon du panier Easy CMD est invalide.')
      }
      await writeSelection(accountKey, draftId)
    }
  }
}
