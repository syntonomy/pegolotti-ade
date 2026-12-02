import desktopProduct from '../../../resources/pegolotti/product.json'

export const RELEASE_REPOSITORY = desktopProduct.releaseRepository
export const RELEASES_URL = `https://github.com/${RELEASE_REPOSITORY}/releases`
export const RELEASES_DOWNLOAD_URL = `${RELEASES_URL}/download`

export function getReleaseTagFromUrl(url: string): string | null {
  try {
    const target = new URL(url)
    const prefix = `/${RELEASE_REPOSITORY}/releases/tag/`
    if (target.origin !== 'https://github.com' || !target.pathname.startsWith(prefix)) {
      return null
    }
    const tag = target.pathname.slice(prefix.length)
    return tag && !tag.includes('/') ? decodeURIComponent(tag) : null
  } catch {
    return null
  }
}
