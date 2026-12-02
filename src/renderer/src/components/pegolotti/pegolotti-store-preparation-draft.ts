import { useAppStore } from '@/store'
import type { PegolottiBasketNeed } from '../../../../shared/pegolotti-basket'
import type { PegolottiBasketDraftState } from '../../../../shared/pegolotti-basket-carts'
import {
  PEGOLOTTI_BASKET_MAX_NEEDS,
  pegolottiBasketDraftSaveSchema,
  pegolottiBasketNeedSchema
} from '../../../../shared/pegolotti-basket-draft-edit'
import type { PegolottiStoreUnit } from '../../../../shared/pegolotti-restaurant-store'

type NativeApi = NonNullable<Window['api']['pegolotti']>
export type StorePreparationApi = Pick<NativeApi, 'basketDraft' | 'saveBasketDraft'> &
  Partial<Pick<NativeApi, 'onBasketDraftChange'>>
type SavedDraft = Awaited<ReturnType<StorePreparationApi['saveBasketDraft']>>
type NeedQuantity = Pick<PegolottiBasketNeed, 'quantity'> & { packQuantity?: number }
type Edit = {
  value: string
  unit: PegolottiStoreUnit
  packQuantity?: number
  original: NeedQuantity
}
type Edits = ReadonlyMap<string, Edit>
type ErrorKind = 'load' | 'save' | 'conflict'
type Snapshot = {
  draft?: PegolottiBasketDraftState
  edits: Edits
  saving: boolean
  error?: ErrorKind
}

const quantitySchema = pegolottiBasketNeedSchema.shape.quantity
const saveDelayMs = 180

function needsByProduct(draft: PegolottiBasketDraftState) {
  return new Map(draft.needs.map((need) => [need.productId, need]))
}

function sameQuantity(a: NeedQuantity | undefined, b: NeedQuantity): boolean {
  return (a?.quantity ?? 0) === b.quantity && a?.packQuantity === b.packQuantity
}

function editedQuantity(edit: Edit): NeedQuantity {
  const quantity = Number(edit.value)
  return { quantity, packQuantity: quantity === 0 ? undefined : edit.packQuantity }
}

function conflicts(draft: PegolottiBasketDraftState, edits: Edits): string[] {
  const known = needsByProduct(draft)
  return [...edits].flatMap(([id, edit]) => {
    const need = known.get(id)
    return !sameQuantity(need, edit.original) && !sameQuantity(need, editedQuantity(edit))
      ? [id]
      : []
  })
}

export function projectStorePreparation(draft: Snapshot['draft'], edits: Edits) {
  const needs = new Map<string, PegolottiBasketNeed>(
    draft?.needs.map((need) => [need.productId, need])
  )
  const invalid = new Set<string>()
  for (const [productId, { value, unit, packQuantity }] of edits) {
    const quantity = Number(value)
    if (quantity === 0) {
      needs.delete(productId)
    } else if (
      !quantitySchema.safeParse(quantity).success ||
      (unit === 'piece' && !Number.isInteger(quantity))
    ) {
      invalid.add(productId)
    } else {
      const previous = needs.get(productId)
      const maximumQuantity =
        previous && previous.maximumQuantity !== previous.quantity
          ? Math.max(quantity, previous.maximumQuantity)
          : quantity
      const need = { ...previous, productId, quantity, maximumQuantity, packQuantity }
      if (packQuantity === undefined) {
        delete need.packQuantity
      }
      needs.set(productId, need)
    }
  }
  return {
    needs: [...needs.values()],
    invalid,
    tooMany: needs.size > PEGOLOTTI_BASKET_MAX_NEEDS
  }
}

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
      if (!this.snapshot.error) {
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
      if (resolveConflict && this.snapshot.error === 'conflict') {
        for (const id of conflicts(draft, edits)) {
          edits.delete(id)
        }
      }
      this.set({
        draft,
        edits,
        ...(resolveConflict || !this.snapshot.draft ? { error: undefined } : {})
      })
      return true
    } catch {
      if (this.current() && version === this.readVersion && !this.snapshot.draft) {
        this.set({ error: 'load' })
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
    const { draft, edits, error } = this.snapshot
    if (!draft || !this.current()) {
      return
    }
    const existing = edits.get(productId)
    const saved = draft.needs.find((need) => need.productId === productId)
    const original = (error !== 'conflict' ? existing?.original : undefined) ??
      saved ?? { quantity: 0 }
    const edit = { value, unit, packQuantity, original }
    const next = new Map(edits)
    if (!this.write && sameQuantity(saved, editedQuantity(edit))) {
      next.delete(productId)
    } else {
      next.set(productId, edit)
    }
    this.set({ edits: next, ...(next.size ? {} : { error: undefined }) })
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
      const known = needsByProduct(saved)
      const remaining = new Map(this.snapshot.edits)
      for (const [id, edit] of edits) {
        const updated = remaining.get(id)
        const need = known.get(id)
        if (updated === edit || (updated && sameQuantity(need, editedQuantity(updated)))) {
          remaining.delete(id)
        } else if (updated) {
          remaining.set(id, { ...updated, original: need ?? { quantity: 0 } })
        }
      }
      this.readVersion += 1
      this.set({ draft: saved, edits: remaining, error: undefined })
    }
    return this.current()
  }

  private async persistBatch(
    draft: PegolottiBasketDraftState,
    edits: Edits,
    allowRebase = true
  ): Promise<PegolottiBasketDraftState | undefined> {
    const { needs, invalid, tooMany } = projectStorePreparation(draft, edits)
    if (invalid.size || tooMany) {
      return
    }
    if (conflicts(draft, edits).length) {
      this.set({ draft, error: 'conflict' })
      return
    }
    const request = pegolottiBasketDraftSaveSchema.safeParse({
      profileId: this.profileId,
      expectedRevision: draft.revision,
      needs
    })
    if (!request.success) {
      this.set({ error: 'save' })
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
        this.set({ error: 'save' })
      }
    }
    return undefined
  }
}
