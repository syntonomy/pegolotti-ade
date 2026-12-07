import product from '../../../resources/pegolotti/product.json'

type DesktopProduct = typeof product & {
  profileDirectoryName?: string
  keychainName?: string
}

declare const PEGOLOTTI_DESKTOP_PRODUCT: DesktopProduct

const desktopProduct: DesktopProduct =
  // oxlint-disable-next-line unicorn/no-typeof-undefined -- absent outside distribution builds.
  typeof PEGOLOTTI_DESKTOP_PRODUCT === 'undefined' ? product : PEGOLOTTI_DESKTOP_PRODUCT

export default desktopProduct
