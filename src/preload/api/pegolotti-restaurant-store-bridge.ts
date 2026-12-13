import { ipcRenderer } from 'electron'
import type { PegolottiRestaurantStoreApi } from '../../shared/pegolotti-restaurant-store'

export const pegolottiRestaurantStoreApi: PegolottiRestaurantStoreApi = {
  purchaseStatistics: (period, scope) =>
    ipcRenderer.invoke('pegolotti:restaurantStore:purchaseStatistics', period, scope),
  listProducts: (query) => ipcRenderer.invoke('pegolotti:restaurantStore:listProducts', query),
  product: (id) => ipcRenderer.invoke('pegolotti:restaurantStore:product', id),
  compareOffers: (target) => ipcRenderer.invoke('pegolotti:restaurantStore:compareOffers', target),
  createProduct: (input) => ipcRenderer.invoke('pegolotti:restaurantStore:createProduct', input),
  renameProduct: (productId, name) =>
    ipcRenderer.invoke('pegolotti:restaurantStore:renameProduct', productId, name),
  linkOffer: (input) => ipcRenderer.invoke('pegolotti:restaurantStore:linkOffer', input),
  setDefaultOffer: (productId, linkId) =>
    ipcRenderer.invoke('pegolotti:restaurantStore:setDefaultOffer', productId, linkId),
  setAlternativeComment: (productId, linkId, comment) =>
    ipcRenderer.invoke(
      'pegolotti:restaurantStore:setAlternativeComment',
      productId,
      linkId,
      comment
    ),
  withdrawLink: (productId, linkId) =>
    ipcRenderer.invoke('pegolotti:restaurantStore:withdrawLink', productId, linkId),
  replacementRules: () => ipcRenderer.invoke('pegolotti:restaurantStore:replacementRules'),
  setReplacementRules: (rules) =>
    ipcRenderer.invoke('pegolotti:restaurantStore:setReplacementRules', rules),
  searchSettings: () => ipcRenderer.invoke('pegolotti:restaurantStore:searchSettings'),
  setSearchSettings: (settings) =>
    ipcRenderer.invoke('pegolotti:restaurantStore:setSearchSettings', settings),
  legacyMerges: () => ipcRenderer.invoke('pegolotti:restaurantStore:legacyMerges'),
  keepLegacyMerge: (sourceId) =>
    ipcRenderer.invoke('pegolotti:restaurantStore:keepLegacyMerge', sourceId),
  productMerges: (productId) =>
    ipcRenderer.invoke('pegolotti:restaurantStore:productMerges', productId),
  separateMerge: (productId, mergeId) =>
    ipcRenderer.invoke('pegolotti:restaurantStore:separateMerge', productId, mergeId),
  proposalReview: (profileId, uid) =>
    ipcRenderer.invoke('pegolotti:restaurantStore:proposalReview', profileId, uid),
  decideProposal: (input) => ipcRenderer.invoke('pegolotti:restaurantStore:decideProposal', input)
}
