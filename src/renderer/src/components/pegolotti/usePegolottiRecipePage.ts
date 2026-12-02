import { useMemo, useState } from 'react'
import type {
  PegolottiRecipeArchiveCursor,
  PegolottiRecipeArchivePage,
  PegolottiRecipeArchivePageRequest
} from '../../../../shared/pegolotti-recipe-archive'
import { usePegolottiRecordRead } from './usePegolottiRecordRead'

export const recipeArchivePageSize = 12

export function useRecipePage<T>(
  read: (request: PegolottiRecipeArchivePageRequest) => Promise<PegolottiRecipeArchivePage<T>>,
  profileId: string
) {
  const [history, setHistory] = useState<(PegolottiRecipeArchiveCursor | undefined)[]>([undefined])
  const request = useMemo(
    () => ({ profileId, limit: recipeArchivePageSize, cursor: history.at(-1) }),
    [profileId, history]
  )
  const page = usePegolottiRecordRead(read, request)
  const previous = history.length > 1 ? () => setHistory((items) => items.slice(0, -1)) : undefined
  const next = page?.status === 'historical' ? page.next : null
  return {
    page,
    offset: request.cursor?.offset ?? 0,
    previous,
    next: next ? () => setHistory((items) => [...items, next]) : undefined,
    restart: () => setHistory([undefined])
  }
}
