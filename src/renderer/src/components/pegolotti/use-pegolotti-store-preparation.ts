import { projectStorePreparation } from './pegolotti-store-preparation-edits'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  StorePreparationDraft,
  type StorePreparationApi
} from './pegolotti-store-preparation-draft'

const empty = { edits: new Map(), saving: false } satisfies ReturnType<
  StorePreparationDraft['getSnapshot']
>
const readEmpty = (): ReturnType<StorePreparationDraft['getSnapshot']> => empty
const noop = () => {}
const disabledSave = () => Promise.resolve(false)
const subscribeEmpty = () => noop

export function usePegolottiStorePreparation(api: StorePreparationApi, profileId: string | null) {
  const model = useMemo(
    () => profileId && new StorePreparationDraft(api, profileId),
    [api, profileId]
  )
  useEffect(() => (model ? model.start() : undefined), [model])
  const {
    draft,
    edits,
    saving,
    errorKind: error
  } = useSyncExternalStore(
    model ? model.subscribe : subscribeEmpty,
    model ? model.getSnapshot : readEmpty
  )
  const { needs, invalid, tooMany } = useMemo(
    () => projectStorePreparation(draft, edits),
    [draft, edits]
  )
  const quantity = useMemo(
    () =>
      draft && model
        ? {
            needs: new Map(needs.map((need) => [need.productId, need])),
            disabled: false,
            onChange: model.change
          }
        : undefined,
    [draft, model, needs]
  )

  return {
    draftCount: needs.length,
    needs,
    pending: edits.size > 0,
    saving,
    invalidCount: invalid.size,
    tooMany,
    error,
    quantity,
    save: model ? model.save : disabledSave,
    receiveSaved: model ? model.receiveSaved : noop,
    refresh: model ? model.refresh : noop
  }
}
