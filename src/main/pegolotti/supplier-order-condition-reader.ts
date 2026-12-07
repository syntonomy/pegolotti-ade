import { createHash } from 'node:crypto'
import type { Element, Root, RootContent } from 'hast'
import type { PegolottiSupplierOrderCondition } from '../../shared/pegolotti-supplier-order-conditions'
import { pegolottiConnectorCheckoutSchema } from '../../shared/pegolotti-connector-checkout'
import {
  pegolottiSupplierOrderRequirementSchema,
  type PegolottiSupplierOrderRequirement
} from '../../shared/pegolotti-supplier-order-requirements'
import { parseConnectorHtml } from './declarative-supplier-response'
import { attribute, parseEuroCents } from './supplier-html'
import {
  evaluateSupplierOrderRequirement,
  normalizeSupplierOrderCategory,
  type SupplierOrderConditionCart
} from './supplier-order-requirement-evaluation'
export type { SupplierOrderConditionCart } from './supplier-order-requirement-evaluation'

const minimumText = /\bminimum\b|\bminimale?\b|\bat\s+least\b/iu
const currentText =
  /\b(?:actuellement|currently|current\s+(?:total|amount|quantity)|your\s+current\s+(?:total|quantity))\b/iu
const blockingText =
  /n[’']avez\s+pas\s+atteint|(?:pas|non)\s+atteint|below\s+(?:the\s+)?minimum|not\s+(?:yet\s+)?(?:met|reached)|must\s+(?:order|purchase|add)|commande\s+(?:impossible|bloqu[eé]e)|impossible\s+de\s+(?:commander|valider)|cannot\s+(?:checkout|place\s+(?:an?\s+)?order)|ordering\s+is\s+disabled/iu
const blockerText =
  /commande\s+(?:impossible|bloqu[eé]e)|impossible\s+de\s+(?:commander|valider)|cannot\s+(?:checkout|place\s+(?:an?\s+)?order)|ordering\s+is\s+disabled/iu

function hidden(node: Element): boolean {
  return (
    /^(?:script|style|template|noscript|input|svg)$/.test(node.tagName) ||
    node.properties.hidden === true ||
    attribute(node, 'aria-hidden') === 'true' ||
    /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(
      attribute(node, 'style') ?? ''
    ) ||
    /(?:^|\s)(?:hidden|hide|d-none|invisible)(?:\s|$)/.test(attribute(node, 'className') ?? '')
  )
}

function* visible(root: Root | RootContent): Generator<Element> {
  if (root.type === 'element') {
    if (hidden(root)) {
      return
    }
    yield root
  }
  if ('children' in root) {
    for (const child of root.children) {
      yield* visible(child)
    }
  }
}

function visibleText(root: Root | RootContent): string {
  if (root.type === 'text') {
    return root.value
  }
  if (root.type === 'element' && hidden(root)) {
    return ''
  }
  return 'children' in root ? root.children.map(visibleText).join(' ') : ''
}

function number(value: string): number | null {
  const parsed = Number(value.replace(/\s/gu, '').replace(',', '.'))
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

function money(text: string) {
  const match =
    /^[^\d€]{0,80}?((?:€|EUR)\s*)?(\d(?:[\d \u00a0]*\d)?(?:[.,]\d{1,2})?)\s*(€|EUR|euros?)?/iu.exec(
      text
    )
  if (!match || (!match[1] && !match[3])) {
    return null
  }
  const cents = parseEuroCents(match[2]!)
  const suffix = text.slice(match[0].length, match[0].length + 30)
  const taxBasis = /^\s*(?:HT|hors\s+taxes?|excl(?:uding)?\.?\s+(?:tax|VAT))\b/iu.test(suffix)
    ? ('HT' as const)
    : /^\s*(?:TTC|incl(?:uding)?\.?\s+(?:tax|VAT))\b/iu.test(suffix)
      ? ('TTC' as const)
      : null
  return cents !== null && cents >= 0 ? { cents, taxBasis } : null
}

function scopeFromText(message: string, node: Element): PegolottiSupplierOrderRequirement['scope'] {
  const fulfillment = /\b(?:livraison|delivery)\b/iu.test(message)
    ? ('delivery' as const)
    : /\b(?:retrait|pickup|pick-up)\b/iu.test(message)
      ? ('pickup' as const)
      : undefined
  const category = /\b(?:cat[eé]gorie|category)\s+["«“']?([^()[\].,:;!?]{1,120})/iu
    .exec(message)?.[1]
    ?.trim()
    .replace(/["»”']$/u, '')
    .trim()
  const products = attribute(node, 'data-product-ids') ?? attribute(node, 'data-product-id')
  const declaredIds = products?.trim().split(/[\s,]+/u)
  const productIds =
    declaredIds &&
    declaredIds.length <= 1000 &&
    declaredIds.every((id) => /^[\w:.-]{1,240}$/u.test(id))
      ? declaredIds
      : undefined
  if (category) {
    return { kind: 'category', category, fulfillment }
  }
  if (productIds?.length) {
    return { kind: 'products', productIds, fulfillment }
  }
  const cart =
    /\b(?:panier|cart|minimum\s+(?:order|purchase)\s+(?:amount|quantity)|minimum\s+de\s+commande|montant\s+minimum\s+de\s+commande)\b/iu.test(
      message
    )
  return { kind: cart ? 'cart' : 'unknown', fulfillment }
}

function signature(rule: PegolottiSupplierOrderRequirement): string {
  const { scope } = rule
  return JSON.stringify([
    rule.kind,
    new URL(rule.sourceUrl).origin,
    rule.kind === 'minimum-quantity'
      ? normalizeSupplierOrderCategory(rule.unit)
      : [rule.currency, rule.taxBasis],
    scope.kind,
    scope.category && normalizeSupplierOrderCategory(scope.category),
    scope.productIds?.toSorted(),
    scope.fulfillment,
    scope.kind === 'unknown'
      ? rule.kind === 'minimum-quantity'
        ? rule.minimum
        : rule.minimumCents
      : undefined
  ])
}

function readMinimum(message: string, node: Element, sourceUrl: string, observedAt: string) {
  const minimum = minimumText.exec(message)
  if (!minimum) {
    return null
  }
  const tail = message.slice(minimum.index + minimum[0].length)
  const current = currentText.exec(message)
  const currentTail = current ? message.slice(current.index + current[0].length) : ''
  const scope = scopeFromText(message, node)
  const amount = money(tail)
  const common = { id: 'observed', sourceUrl, scope }
  let rule: PegolottiSupplierOrderRequirement
  let condition: PegolottiSupplierOrderCondition
  if (amount && amount.cents > 0) {
    rule = {
      ...common,
      kind: 'minimum-amount',
      minimumCents: amount.cents,
      currency: 'EUR',
      taxBasis: amount.taxBasis
    }
    const observed = current ? money(currentTail) : null
    const currentCents = observed && observed.taxBasis === amount.taxBasis ? observed.cents : null
    condition = {
      ...rule,
      observedAt,
      message,
      currentCents,
      blocksCheckout:
        blockingText.test(message) || (currentCents !== null && currentCents < amount.cents)
    }
  } else {
    const value = /^[^\d]{0,80}(\d+(?:[.,]\d+)?)/u.exec(tail)
    const quantity = value && number(value[1]!)
    if (
      !quantity ||
      !/quantit[eé]|quantity|articles?|produits?|pi[eè]ces?|units?|items?|desserts?/iu.test(message)
    ) {
      return null
    }
    const unit =
      /^(?:\s*)(articles?|produits?|pi[eè]ces?|units?|items?|desserts?|kg)\b/iu.exec(
        tail.slice(value![0].length)
      )?.[1] ?? 'articles'
    rule = { ...common, kind: 'minimum-quantity', minimum: quantity, unit }
    const observed = current && /^[^\d]{0,80}(\d+(?:[.,]\d+)?)/u.exec(currentTail)
    const currentQuantity = observed ? number(observed[1]!) : null
    condition = {
      ...rule,
      observedAt,
      message,
      current: currentQuantity,
      blocksCheckout:
        blockingText.test(message) || (currentQuantity !== null && currentQuantity < quantity)
    }
  }
  const parsed = pegolottiSupplierOrderRequirementSchema.safeParse(rule)
  if (!parsed.success) {
    return null
  }
  const id = `minimum-${createHash('sha256').update(signature(parsed.data)).digest('hex').slice(0, 20)}`
  return { requirement: { ...parsed.data, id }, condition: { ...condition, id } }
}

function checkoutPath(nodes: Element[], source: URL): string | undefined {
  const paths = new Set<string>()
  for (const node of nodes) {
    if (node.tagName !== 'a' || Object.keys(node.properties).some((key) => /^on/i.test(key))) {
      continue
    }
    const label = visibleText(node).replace(/\s+/gu, ' ').trim()
    if (
      !/^(?:commander|passer\s+(?:(?:la|ma|une|votre)\s+)?commande|continuer\s+(?:(?:la|ma|votre)\s+)?commande|checkout|(?:proceed|continue)(?:\s+to)?\s+checkout)$/iu.test(
        label
      )
    ) {
      continue
    }
    const method = attribute(node, 'data-method') ?? attribute(node, 'data-turbo-method')
    if (method && !/^get$/iu.test(method)) {
      continue
    }
    const target = URL.parse(attribute(node, 'href') ?? '', source.href)
    if (
      !target ||
      target.origin !== source.origin ||
      target.username ||
      target.password ||
      target.search ||
      target.hash ||
      target.pathname === source.pathname
    ) {
      continue
    }
    if (
      pegolottiConnectorCheckoutSchema.safeParse({
        state: 'supported',
        reviewPath: target.pathname
      }).success
    ) {
      paths.add(target.pathname)
    }
  }
  return paths.size === 1 ? [...paths][0] : undefined
}

export function readSupplierOrderConditions(
  html: string,
  sourceUrl: string,
  cart: SupplierOrderConditionCart,
  previousRequirements: readonly PegolottiSupplierOrderRequirement[] = []
) {
  const source = new URL(sourceUrl)
  const observedAt = new Date().toISOString()
  const nodes = [...visible(parseConnectorHtml(html))]
  const requirements = new Map(previousRequirements.map((rule) => [signature(rule), rule]))
  const observed = new Map<string, PegolottiSupplierOrderCondition>()
  const messages = new Set<string>()
  for (const node of nodes) {
    if (
      !(
        node.tagName === 'p' ||
        attribute(node, 'role') === 'alert' ||
        /(?:^|\s)alert(?:-warning|-danger)?(?:\s|$)/u.test(attribute(node, 'className') ?? '')
      )
    ) {
      continue
    }
    const message = visibleText(node).replace(/\s+/gu, ' ').trim().slice(0, 2000)
    if (messages.has(message)) {
      continue
    }
    messages.add(message)
    const minimum = readMinimum(message, node, source.href, observedAt)
    if (minimum) {
      const key = signature(minimum.requirement)
      const requirement = {
        ...minimum.requirement,
        id: requirements.get(key)?.id ?? minimum.requirement.id
      }
      requirements.set(key, requirement)
      observed.set(requirement.id, { ...minimum.condition, id: requirement.id })
    } else if (blockerText.test(message)) {
      const id = `blocker-${createHash('sha256').update(message).digest('hex').slice(0, 20)}`
      observed.set(id, {
        id,
        kind: 'portal-blocker',
        scope: { kind: 'unknown' },
        sourceUrl: source.href,
        observedAt,
        message,
        blocksCheckout: true
      })
    }
    if (requirements.size + observed.size >= 100) {
      break
    }
  }
  const conditions = [...requirements.values()].map(
    (requirement) =>
      observed.get(requirement.id) ??
      evaluateSupplierOrderRequirement(requirement, cart, observedAt)
  )
  for (const condition of observed.values()) {
    if (condition.kind === 'portal-blocker') {
      conditions.push(condition)
    }
  }
  return {
    conditions: conditions.slice(0, 100),
    requirements: [...requirements.values()].slice(0, 100),
    checkoutPath: checkoutPath(nodes, source)
  }
}
