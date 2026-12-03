import {
  projectStorePreparation,
  storePreparationNeedsByProduct,
  sameStorePreparationQuantity,
  storePreparationEditQuantity,
  storePreparationConflicts,
  type StorePreparationEdits
} from './pegolotti-store-preparation-edits'
import { useAppStore } from '@/store'
import type { PegolottiBasketDraftState } from '../../../../shared/pegolotti-basket-carts'
import { pegolottiBasketDraftSaveSchema } from '../../../../shared/pegolotti-basket-draft-edit'
import type { PegolottiStoreUnit } from '../../../../shared/pegolotti-restaurant-store'

type NativeApi = NonNullable<Window['api']['pegolotti']>
export type StorePreparationApi = Pick<NativeApi, 'basketDraft' | 'saveBasketDraft'> &
  Partial<Pick<NativeApi, 'onBasketDraftChange'>>
type SavedDraft = Awaited<ReturnType<StorePreparationApi['saveBasketDraft']>>
type ErrorKind = 'load' | 'save' | 'conflict'
type Snapshot = {
  draft?: PegolottiBasketDraftState
  edits: StorePreparationEdits
  saving: boolean
  errorKind?: ErrorKind
}

const saveDelayMs = 180

export class StorePreparationDraft {
  private snapshot: Snapshot = { edits: new Map(), saving: false }
  private readonly listeners = new Set<() => void>()
  private readVersion = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private write: Promise<boolean> | undefined
  private refreshPending = false

  constructor(
    private readonly api: StorePreparationApi,
    private readonly profileId: string
  ) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = (): Snapshot => this.snapshot

  private set(next: Partial<Snapshot>): void {
    this.snapshot = { ...this.snapshot, ...next }
    for (const listener of this.listeners) {
      listener()
    }
  }

  private current(): boolean {
    const state = useAppStore.getState()
    return !state.orcaProfileSwitching && state.activeOrcaProfileId === this.profileId
  }

  start(): () => void {
    void this.read()
    const unsubscribe = this.api.onBasketDraftChange?.((profileId) => {
      if (profileId !== this.profileId || !this.current()) {
        return
      }
      if (this.write) {
        this.refreshPending = true
      } else {
        void this.read()
      }
    })
    return () => {
      unsubscribe?.()
      clearTimeout(this.timer)
      if (!this.write) {
        this.readVersion += 1
      }
      if (!this.snapshot.errorKind) {
        void this.save()
      }
    }
  }

  private async read(resolveConflict = false): Promise<boolean> {
    if (!this.current()) {
      return false
    }
    const version = ++this.readVersion
    try {
      const draft = await this.api.basketDraft()
      if (!this.current() || version !== this.readVersion) {
        return false
      }
      const edits = new Map(this.snapshot.edits)
      if (resolveConflict && this.snapshot.errorKind === 'conflict') {
        for (const id of storePreparationConflicts(draft, edits)) {
          edits.delete(id)
        }
      }
      this.set({
        draft,
        edits,
        ...(resolveConflict || !this.snapshot.draft ? { errorKind: undefined } : {})
      })
      return true
    } catch {
      if (this.current() && version === this.readVersion && !this.snapshot.draft) {
        this.set({
          errorKind: 'load'
        })
      }
      return false
    }
  }

  readonly refresh = (): void => {
    void this.read(true).then((loaded) => {
      if (loaded && this.snapshot.edits.size) {
        void this.save()
      }
    })
  }

  readonly change = (
    productId: string,
    value: string,
    unit: PegolottiStoreUnit,
    packQuantity?: number
  ): void => {
    const { draft, edits, errorKind } = this.snapshot
    if (!draft || !this.current()) {
      return
    }
    const existing = edits.get(productId)
    const saved = draft.needs.find((need) => need.productId === productId)
    const original = (errorKind !== 'conflict' ? existing?.original : undefined) ??
      saved ?? { quantity: 0 }
    const edit = { value, unit, packQuantity, original }
    const next = new Map(edits)
    if (!this.write && sameStorePreparationQuantity(saved, storePreparationEditQuantity(edit))) {
      next.delete(productId)
    } else {
      next.set(productId, edit)
    }
    this.set({ edits: next, ...(next.size ? {} : { errorKind: undefined }) })
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.save(), saveDelayMs)
  }

  readonly receiveSaved = (saved: SavedDraft): void => {
    if (!this.current()) {
      return
    }
    if (this.write) {
      this.refreshPending = true
    } else {
      this.readVersion += 1
      this.set({ draft: { ...saved.draft, revision: saved.revision } })
    }
  }

  readonly save = (): Promise<boolean> => {
    clearTimeout(this.timer)
    if (this.write) {
      return this.write
    }
    if (!this.current() || !this.snapshot.draft) {
      return Promise.resolve(false)
    }
    if (!this.snapshot.edits.size) {
      return Promise.resolve(true)
    }
    this.set({ saving: true })
    this.write = Promise.resolve()
      .then(() => this.persist())
      .finally(() => {
        this.write = undefined
        this.set({ saving: false })
        if (this.refreshPending) {
          this.refreshPending = false
          void this.read()
        }
      })
    return this.write
  }

  private async persist(): Promise<boolean> {
    while (this.current() && this.snapshot.edits.size) {
      const { draft, edits } = this.snapshot
      if (!draft) {
        return false
      }
      const saved = await this.persistBatch(draft, edits)
      if (!saved || !this.current()) {
        return false
      }
      const known = storePreparationNeedsByProduct(saved)
      const remaining = new Map(this.snapshot.edits)
      for (const [id, edit] of edits) {
        const updated = remaining.get(id)
        const need = known.get(id)
        if (
          updated === edit ||
          (updated && sameStorePreparationQuantity(need, storePreparationEditQuantity(updated)))
        ) {
          remaining.delete(id)
        } else if (updated) {
          remaining.set(id, { ...updated, original: need ?? { quantity: 0 } })
        }
      }
      this.readVersion += 1
      this.set({ draft: saved, edits: remaining, errorKind: undefined })
    }
    return this.current()
  }

  private async persistBatch(
    draft: PegolottiBasketDraftState,
    edits: StorePreparationEdits,
    allowRebase = true
  ): Promise<PegolottiBasketDraftState | undefined> {
    const { needs, invalid, tooMany } = projectStorePreparation(draft, edits)
    if (invalid.size || tooMany) {
      return
    }
    if (storePreparationConflicts(draft, edits).length) {
      this.set({
        draft,
        errorKind: 'conflict'
      })
      return
    }
    const request = pegolottiBasketDraftSaveSchema.safeParse({
      profileId: this.profileId,
      expectedRevision: draft.revision,
      needs
    })
    if (!request.success) {
      this.set({
        errorKind: 'save'
      })
      return
    }
    try {
      const saved = await this.api.saveBasketDraft(request.data)
      return { ...saved.draft, revision: saved.revision }
    } catch {
      if (!this.current()) {
        return
      }
      const loaded = allowRebase && (await this.read())
      const latest = this.snapshot.draft
      if (loaded && latest && latest.revision !== draft.revision && this.current()) {
        return this.persistBatch(latest, edits, false)
      }
      if (this.current()) {
        this.set({
          errorKind: 'save'
        })
      }
    }
    return undefined
  }
}
