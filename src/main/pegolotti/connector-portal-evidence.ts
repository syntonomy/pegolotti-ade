import type { Element, Root, RootContent } from 'hast'
import { isPrestaShopCategoryPath } from '../../shared/pegolotti-connector-routes'
import { connectorObservedPath, isConnectorReadPath } from './connector-portal-route-policy'
import { describeConnectorPortalStructure } from './connector-portal-structure'
import { describePrestaShopPortal } from './prestashop-portal-observation'
import { attribute, elements, textContent } from './supplier-html'
import { observeConnectorPageCapabilities } from './connector-observed-capabilities'
import { withConnectorDeliveryTerms } from './connector-delivery-terms-evidence'

const writeLabel =
  /\b(?:(?:nouvel(?:le)?|new|créer|create|place|passer|démarrer|start)\s+(?:(?:un|une|a|an|the)\s+)?(?:commande|order|panier|cart)|ajouter|add|supprimer|retirer|remove|delete|modifier|edit|enregistrer|valider|confirmer|checkout|payer|annuler|cancel|commander|recommander)\b/iu
const hiddenElement = /^(?:script|style|template|noscript|meta|link|svg)$/
const siteChrome = /^(?:header|footer|nav)$/
const maxPortalLinks = 90
const publicHostname = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/i
const privateHostname = /\.(?:localhost|local|internal|lan|corp|home|test|invalid|example|onion)$/i

type PortalLink = { path: string; label: string }
type PortalButton = {
  label: string
  type: 'link' | 'button' | 'submit' | 'reset'
  selector?: string
  path?: string
}

export type PegolottiConnectorPortalEvidence = {
  path: string
  title: string
  catalogueProtocol?: 'easycmd' | 'prestashop'
  prestashop?: NonNullable<ReturnType<typeof describePrestaShopPortal>>['evidence'] & {
    categoryPaths: string[]
    categoryPathsIncomplete?: true
  }
  scripts?: string[]
  headings: { tag: string; text: string }[]
  links: PortalLink[]
  publicSites: { origin: string; label: string }[]
  buttons: PortalButton[]
  forms: {
    path: string
    method: 'GET' | 'POST' | 'DIALOG'
    fields: { name: string; type: string }[]
    buttons: PortalButton[]
  }[]
  structure: string[]
} & ReturnType<typeof withConnectorDeliveryTerms>

function textLabel(value: string): string {
  return value
    .replace(/\b[\w.%+-]+@[\w.-]+\.[a-z]{2,}\b/gi, '[adresse masquée]')
    .replace(
      /\b(?:[a-f\d]{8}-[a-f\d-]{27,}|[\w-]{30,}|[\w-]{4,}\.[\w-]{15,}\.[\w.-]{15,})\b/gi,
      '[identifiant masqué]'
    )
    .replace(/(?:\+\d{1,3}[ .-]?)?(?:\(?\d{2,4}\)?[ .-]?){4,6}/g, '[numéro masqué]')
    .slice(0, 130)
}

function isHidden(node: Element): boolean {
  return (
    hiddenElement.test(node.tagName) ||
    node.properties.hidden === true ||
    attribute(node, 'aria-hidden') === 'true' ||
    /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(
      attribute(node, 'style') ?? ''
    )
  )
}

function* visibleContent(root: Root | RootContent): Generator<RootContent> {
  const stack: (Root | RootContent)[] = [root]
  while (stack.length > 0) {
    const node = stack.pop()!
    if (node.type === 'element' && isHidden(node)) {
      continue
    }
    if (node.type !== 'root') {
      yield node
    }
    if ('children' in node && (node.type !== 'element' || node.tagName !== 'textarea')) {
      for (let index = node.children.length - 1; index >= 0; index--) {
        stack.push(node.children[index]!)
      }
    }
  }
}

function visibleText(node: Root | Element): string {
  return [...visibleContent(node)]
    .flatMap((part) => (part.type === 'text' ? [part.value] : []))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function controlLabel(node: Element): string {
  return textLabel(
    visibleText(node) || attribute(node, 'aria-label') || attribute(node, 'title') || ''
  )
}

function describeButton(node: Element, url: string): PortalButton[] {
  const type = attribute(node, 'type')?.toLowerCase()
  const link = node.tagName === 'a'
  const buttonRole = attribute(node, 'role') === 'button'
  const button =
    node.tagName === 'button' ||
    (node.tagName === 'input' && /^(?:button|submit|reset|image)$/.test(type ?? '')) ||
    buttonRole
  const label = button || link ? controlLabel(node) : ''
  if (!label || !(button || (link && writeLabel.test(label)))) {
    return []
  }
  const action = attribute(node, link ? 'href' : 'formaction')
  const path = action && connectorObservedPath(action, url)
  const selector = describeConnectorPortalStructure(node)
  return [
    {
      label,
      type: link
        ? 'link'
        : type === 'button' || type === 'reset'
          ? type
          : buttonRole
            ? 'button'
            : 'submit',
      ...(selector && { selector }),
      ...(path && { path })
    }
  ]
}

function describeForm(form: Element, url: string): PegolottiConnectorPortalEvidence['forms'] {
  const path = connectorObservedPath(attribute(form, 'action') || url, url)
  if (!path) {
    return []
  }
  const declaredMethod = attribute(form, 'method')?.toUpperCase()
  const method = declaredMethod === 'POST' || declaredMethod === 'DIALOG' ? declaredMethod : 'GET'
  const fields = [...visibleContent(form)]
    .flatMap((node) => {
      if (node.type !== 'element' || !/^(input|select|textarea)$/.test(node.tagName)) {
        return []
      }
      const name = attribute(node, 'name')
      const type = attribute(node, 'type')?.toLowerCase() ?? node.tagName
      return name &&
        /^[\p{L}\p{N}._[\]-]{1,64}$/u.test(name) &&
        !/token|password|motdepasse|secret|session|csrf|nonce|cookie|captcha|otp/i.test(name) &&
        /^(?:input|textarea|select|text|search|number|tel|date|email|radio|checkbox|range|url)$/.test(
          type
        )
        ? [{ name, type }]
        : []
    })
    .slice(0, 20)
  const buttons = [...visibleContent(form)]
    .flatMap((node) => (node.type === 'element' ? describeButton(node, url) : []))
    .slice(0, 12)
  return [{ path, method, fields, buttons }]
}

export function describeConnectorPortalPublicSites(document: Root, location: URL) {
  const sites = new Map<string, { origin: string; label: string }>()
  const remember = (value: string, label: string) => {
    const url = URL.parse(value, location.href)
    if (
      url &&
      url.hostname !== location.hostname &&
      /^https?:$/.test(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.port &&
      publicHostname.test(url.hostname) &&
      !privateHostname.test(url.hostname) &&
      sites.size < 16
    ) {
      const { origin } = url
      if (!sites.has(origin)) {
        sites.set(origin, { origin, label: label || url.hostname })
      }
    }
  }
  for (const chrome of visibleContent(document)) {
    if (
      chrome.type !== 'element' ||
      !(
        siteChrome.test(chrome.tagName) ||
        /^(banner|contentinfo|navigation)$/.test(attribute(chrome, 'role') ?? '')
      )
    ) {
      continue
    }
    for (const part of visibleContent(chrome)) {
      if (part.type === 'element' && part.tagName === 'a') {
        const href = attribute(part, 'href')
        if (href) {
          remember(href, controlLabel(part))
        }
      } else if (part.type === 'text') {
        for (const domain of part.value.matchAll(
          /(?:^|[^\w.@-])((?:[a-z0-9-]+\.)+[a-z]{2,24})(?![\w-])/gi
        )) {
          remember(`https://${domain[1]}`, domain[1]!)
        }
      }
    }
  }
  return [...sites.values()]
}

export function describeConnectorPortalDocument(document: Root, location: URL) {
  const nodes = [...visibleContent(document)].filter(
    (node): node is Element => node.type === 'element'
  )
  const title = elements(document, (node) => node.tagName === 'title')[0]
  const buttons = nodes.flatMap((node) =>
    /^(a|button|input)$/.test(node.tagName) || attribute(node, 'role') === 'button'
      ? describeButton(node, location.href)
      : []
  )
  const blockedPaths = new Set<string>()
  const links = new Map<string, PortalLink>()
  const presta = describePrestaShopPortal(document, location)
  for (const anchor of nodes.filter((node) => node.tagName === 'a')) {
    const href = attribute(anchor, 'href')
    const path = href && connectorObservedPath(href, location.href)
    const label = controlLabel(anchor)
    const method = attribute(anchor, 'data-method') ?? attribute(anchor, 'data-turbo-method')
    if (path && method && !/^get$/i.test(method)) {
      blockedPaths.add(path.toLowerCase())
    }
    if (path && label && isConnectorReadPath(path)) {
      links.set(path, { path, label })
    }
  }
  const prestaBrowsePaths = new Set<string>()
  if (presta) {
    const visible = new Set(nodes)
    for (const [path, anchor] of presta.browsing) {
      const categoryPath = new URL(path, location).pathname
      const readPath = categoryPath.replace(/\/(\d+)-commander$/i, '/$1-category')
      if (
        visible.has(anchor) &&
        isConnectorReadPath(readPath) &&
        !blockedPaths.has(categoryPath.toLowerCase())
      ) {
        prestaBrowsePaths.add(path)
        links.set(path, { path, label: controlLabel(anchor) || 'Catalogue' })
      }
    }
  }
  const linksForAgent = [...links.values()]
    .filter(({ path }) => !blockedPaths.has(path.toLowerCase()))
    .slice(0, maxPortalLinks)
  const nextCataloguePath = presta?.evidence.nextCataloguePath
  const nextCatalogueLink =
    nextCataloguePath && prestaBrowsePaths.has(nextCataloguePath)
      ? links.get(nextCataloguePath)
      : undefined
  if (nextCatalogueLink && !linksForAgent.includes(nextCatalogueLink)) {
    linksForAgent.splice(maxPortalLinks - 1, 1, nextCatalogueLink)
  }
  const categoryPaths = [...prestaBrowsePaths].filter(isPrestaShopCategoryPath)
  const evidence: PegolottiConnectorPortalEvidence = {
    path:
      location.pathname +
      (presta &&
      (/^\?page=[1-9]\d{0,3}$/.test(location.search) ||
        presta.evidence.cartReadPath === location.pathname + location.search)
        ? location.search
        : ''),
    ...(presta && {
      catalogueProtocol: 'prestashop',
      prestashop: {
        ...presta.evidence,
        cartReadPath:
          presta.evidence.cartReadPath && prestaBrowsePaths.has(presta.evidence.cartReadPath)
            ? presta.evidence.cartReadPath
            : undefined,
        nextCataloguePath: nextCatalogueLink?.path,
        categoryPaths: categoryPaths.slice(0, 128),
        ...(categoryPaths.length > 128 && { categoryPathsIncomplete: true }),
        ...(nextCataloguePath && !nextCatalogueLink && { paginationIncomplete: true })
      }
    }),
    title: title ? textLabel(textContent(title)) : '',
    ...withConnectorDeliveryTerms(
      presta?.evidence.accountMarker
        ? observeConnectorPageCapabilities(document, location.pathname, presta.evidence.page)
        : [],
      visibleText(document),
      location.pathname
    ),
    headings: nodes
      .filter((node) => /^(h[1-4]|th|legend)$/.test(node.tagName))
      .slice(0, 32)
      .map((node) => ({ tag: node.tagName, text: textLabel(visibleText(node)) }))
      .filter(({ text }) => text),
    links: linksForAgent,
    publicSites: describeConnectorPortalPublicSites(document, location),
    buttons: buttons.slice(0, 40),
    forms: nodes
      .filter((node) => node.tagName === 'form')
      .slice(0, 12)
      .flatMap((node) => describeForm(node, location.href)),
    structure: [
      ...new Set(nodes.map(describeConnectorPortalStructure).filter((entry) => entry !== null))
    ].slice(0, 95)
  }
  return { evidence, blockedPaths, prestaBrowsePaths }
}
