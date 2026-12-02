import { findPage } from '@/store/slices/browser/pages/browser-page-records'
import type { BrowserPage } from '../../../../../shared/browser/workspaces/browser-workspace-types'

const PRIVATE_PAGE_SEGMENT =
  /(?:^|[./_-])(?:accounts?|auth|authorize|authentication|callback|checkout|connexion|login|log-in|oauth2?|oidc|password|register|signin|sign-in|signup|sign-up|sso)(?:$|[./_-])/i

export function visibleWorldBrowserUrl(webview: Electron.WebviewTag): string | null {
  try {
    if (webview.getAttribute('partition')?.startsWith('persist:pegolotti-')) {
      return null
    }
    const url = new URL(webview.getURL())
    return (url.protocol === 'http:' || url.protocol === 'https:') &&
      !url.username &&
      !url.password &&
      !PRIVATE_PAGE_SEGMENT.test(`${url.hostname}${decodeURIComponent(url.pathname)}`)
      ? url.href
      : null
  } catch {
    return null
  }
}

export function findWorldBrowserPage(
  pages: Record<string, BrowserPage[]>,
  pageId: string,
  worktreeId: string | undefined
): BrowserPage | null {
  const page = findPage(pages, pageId)
  return page &&
    worktreeId &&
    page.worktreeId === worktreeId &&
    !page.docLocation &&
    !page.remoteBrowserPageId &&
    !page.browserRuntimeEnvironmentId
    ? page
    : null
}
