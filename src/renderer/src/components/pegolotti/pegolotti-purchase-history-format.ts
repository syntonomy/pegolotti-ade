import type { PegolottiStoreUnit } from '../../../../shared/pegolotti-restaurant-store'
import { restaurantUnitLabels } from './PegolottiStoreSelect'

export const purchaseHistoryPeriods = [
  ['7', '7 derniers jours'],
  ['30', '30 derniers jours'],
  ['90', '90 derniers jours'],
  ['all', 'Toutes les dates']
] as const

export const purchaseQuantities = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6 })

export function formatPurchaseQuantity(value: number, unit: PegolottiStoreUnit): string {
  const label = unit === 'piece' && value !== 1 ? 'pièces' : restaurantUnitLabels[unit]
  return `${purchaseQuantities.format(value)} ${label}`
}

export function purchaseOrderCount(count: number): string {
  return `${count.toLocaleString('fr-FR')} ${count === 1 ? 'commande' : 'commandes'}`
}
