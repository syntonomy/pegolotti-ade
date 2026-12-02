import desktopProduct from '../../../resources/pegolotti/product.json'

export function isAutomaticUpdatesEnabled(value: boolean | undefined): boolean {
  return value ?? desktopProduct.automaticUpdatesByDefault
}
