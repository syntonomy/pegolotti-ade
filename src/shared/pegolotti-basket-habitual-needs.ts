import type { PegolottiStoreProduct } from './pegolotti-restaurant-store'

/** An article the restaurant usually reorders around now, with its usual quantity. */
export type PegolottiHabitualNeed = {
  product: PegolottiStoreProduct
  /** Usual quantity rounded up to the reference offer's minimum and order step. */
  quantity: number
  usualQuantity: number
  cadenceDays: number
  lastOrderedOn: string
  dueOn: string
  orders: number
}

export type PegolottiBasketHabitualNeeds =
  | { enabled: false }
  | { enabled: true; needs: PegolottiHabitualNeed[] }

export type PegolottiBasketHabitualNeedsApi = {
  basketHabitualNeeds(profileId: string): Promise<PegolottiBasketHabitualNeeds>
}
