import type { Root } from 'hast'
import { attribute, elements } from './supplier-html'

export const easyCmdOrderPaths = {
  pending: '/Home/CommandesEnAttente',
  validated: '/Home/CommandesValide'
} as const

export type EasyCmdOrderList = keyof typeof easyCmdOrderPaths

export function easyCmdOrderListPage(url: URL, kind?: EasyCmdOrderList): number | null {
  const listed = kind
    ? url.pathname === easyCmdOrderPaths[kind]
    : Object.values(easyCmdOrderPaths).some((path) => path === url.pathname)
  if (!listed || url.hash) {
    return null
  }
  if (!url.search) {
    return 1
  }
  const page = url.searchParams.get('Page_no')
  if (url.searchParams.size !== 1 || !page || !/^[1-9]\d{0,5}$/.test(page)) {
    return null
  }
  return Number(page)
}

export function orderListPages(document: Root, url: URL, kind: EasyCmdOrderList) {
  const paths = new Map<number, string>()
  for (const link of elements(document, (node) => node.tagName === 'a')) {
    const href = attribute(link, 'href')
    const target = href && URL.parse(href, url)
    if (!target || target.origin !== url.origin || target.username || target.password) {
      continue
    }
    const number = easyCmdOrderListPage(target, kind)
    if (number !== null) {
      paths.set(number, target.pathname + target.search)
    }
  }
  return paths
}

/** A link back to the current page (such as a menu entry) is not a pager. */
export function hasOtherOrderListPage(links: ReadonlyMap<number, unknown>, page: number) {
  return [...links.keys()].some((number) => number !== page)
}
