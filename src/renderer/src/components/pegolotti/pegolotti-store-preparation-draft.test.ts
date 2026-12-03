import { expect, it, vi } from 'vitest'
import type { PegolottiBasketNeed } from '../../../../shared/pegolotti-basket'
import {
  StorePreparationDraft,
  type StorePreparationApi
} from './pegolotti-store-preparation-draft'

vi.mock('@/store', () => ({
  useAppStore: {
    getState: () => ({ activeOrcaProfileId: 'restaurant', orcaProfileSwitching: false })
  }
}))

const flour = 'f8c788cb-65cb-4d7d-9a74-2bf2fc6de481'
const boxes = '90c43a0a-5552-4bc4-ae19-ec131dc308d9'

function fixture() {
  let counter = 0
  let state = {
    needs: [
      { productId: flour, quantity: 1, maximumQuantity: 5, acceptAlternatives: true }
    ] as PegolottiBasketNeed[],
    terms: [],
    revision: '0'.repeat(64)
  }
  let notify = (_profileId: string) => {}
  const replace = (needs: PegolottiBasketNeed[]) => {
    state = { ...state, needs, revision: (++counter).toString(16).padStart(64, '0') }
    return state
  }
  const api: StorePreparationApi = {
    basketDraft: async () => state,
    onBasketDraftChange(listener) {
      notify = listener
      return () => {
        notify = () => {}
      }
    },
    async saveBasketDraft({ expectedRevision, needs }) {
      if (expectedRevision !== state.revision) {
        throw new Error('Préparation modifiée')
      }
      const { revision, ...draft } = replace(needs)
      return { draft, revision }
    }
  }
  return { api, replace, notify: (profileId: string) => notify(profileId) }
}

async function open(api: StorePreparationApi) {
  const session = new StorePreparationDraft(api, 'restaurant')
  const stop = session.start()
  await vi.waitFor(() => expect(session.getSnapshot().draft).toBeDefined())
  return { session, stop }
}

it('flushes newer quantities typed during a save and keeps the existing limit', async () => {
  const { api } = fixture()
  const save = api.saveBasketDraft
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  api.saveBasketDraft = async (request) => {
    entered.resolve()
    await release.promise
    return save(request)
  }
  const { session, stop } = await open(api)
  try {
    session.change(flour, '2', 'kg')
    const finished = session.save()
    await entered.promise
    session.change(flour, '3.5', 'kg')
    session.change(boxes, '2', 'piece')
    release.resolve()
    expect(await finished).toBe(true)
    expect((await api.basketDraft()).needs).toEqual([
      { productId: flour, quantity: 3.5, maximumQuantity: 5, acceptAlternatives: true },
      { productId: boxes, quantity: 2, maximumQuantity: 2 }
    ])
  } finally {
    stop()
  }
})

it('merges a concurrent change on another article and reloads an explicit same-article conflict', async () => {
  const { api, replace } = fixture()
  const { session, stop } = await open(api)
  try {
    session.change(flour, '2', 'kg')
    replace([
      { productId: flour, quantity: 1, maximumQuantity: 5, acceptAlternatives: true },
      { productId: boxes, quantity: 4, maximumQuantity: 4 }
    ])
    await session.save()
    expect((await api.basketDraft()).needs.map(({ quantity }) => quantity)).toEqual([2, 4])

    session.change(flour, '5', 'kg')
    session.change(boxes, '2', 'piece')
    replace([
      { productId: flour, quantity: 3, maximumQuantity: 5, acceptAlternatives: true },
      { productId: boxes, quantity: 4, maximumQuantity: 4 }
    ])
    expect(await session.save()).toBe(false)
    expect(session.getSnapshot().errorKind).toBe('conflict')
    expect((await api.basketDraft()).needs.map(({ quantity }) => quantity)).toEqual([3, 4])
    session.refresh()
    await vi.waitFor(async () => {
      expect((await api.basketDraft()).needs.map(({ quantity }) => quantity)).toEqual([3, 2])
      expect(session.getSnapshot().errorKind).toBeUndefined()
    })
  } finally {
    stop()
  }
})

it('refreshes an incoming saved quantity and flushes a removal when leaving the page', async () => {
  const { api, replace, notify } = fixture()
  const { session, stop } = await open(api)
  replace([{ productId: flour, quantity: 3, maximumQuantity: 5 }])
  notify('restaurant')
  await vi.waitFor(() => expect(session.getSnapshot().draft?.needs[0]?.quantity).toBe(3))
  session.change(flour, '0', 'kg')
  stop()
  await vi.waitFor(async () => expect((await api.basketDraft()).needs).toEqual([]))
})
