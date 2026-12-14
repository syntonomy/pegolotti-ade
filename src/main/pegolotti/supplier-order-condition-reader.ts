import { createHash } from 'node:crypto'
import type { Element, Root, RootContent } from 'hast'
import type { PegolottiSupplierOrderCondition } from '../../shared/pegolotti-supplier-order-conditions'
import {
  pegolottiSupplierOrderRequirementSchema,
  supplierOrderRequirementIdentity,
  type PegolottiSupplierOrderRequirement
} from '../../shared/pegolotti-supplier-order-requirements'
import { parseConnectorHtml } from './declarative-supplier-response'
import { attribute, parseEuroCents } from './supplier-html'
import { readSupplierOrderCheckoutPath } from './supplier-order-checkout-link'
import {
  readSupplierOrderConditionScope,
  readSupplierOrderProductIds
} from './supplier-order-condition-scope'
import {
  evaluateSupplierOrderRequirement,
  type SupplierOrderConditionCart
} from './supplier-order-requirement-evaluation'
export type { SupplierOrderConditionCart } from './supplier-order-requirement-evaluation'

const minimumText = /\bminimum\b|\bminimale?\b|\bat\s+least\b/iu
const sentenceBoundary = /(?<!excl\.)(?<!incl\.)(?<=[.!?;])\s+/iu
const currentText =
  /\b(?:actuellement|montant\s+actuel|currently|current\s+(?:total|amount|quantity)|your\s+current\s+(?:total|quantity))\b/iu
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

type VisibleOrderNode = { node: Element; productIds?: string[]; parent?: Element }

function* visible(
  root: Root | RootContent,
  productIds?: string[],
  parent?: Element
): Generator<VisibleOrderNode> {
  if (root.type === 'element') {
    if (hidden(root)) {
      return
    }
    const declaredIds = readSupplierOrderProductIds(root)
    if (declaredIds !== undefined) {
      productIds = declaredIds ?? undefined
    }
    yield { node: root, productIds, parent }
  }
  if ('children' in root) {
    for (const child of root.children) {
      yield* visible(child, productIds, root.type === 'element' ? root : parent)
    }
  }
}

function orderMessages(nodes: VisibleOrderNode[]) {
  const candidates = nodes.flatMap((entry) => {
    const node = entry.node
    if (
      !(
        /^(?:p|div|section|li)$/u.test(node.tagName) ||
        attribute(node, 'role') === 'alert' ||
        /(?:^|\s)alert(?:-warning|-danger)?(?:\s|$)/u.test(attribute(node, 'className') ?? '')
      )
    ) {
      return []
    }
    const message = visibleText(node).replace(/\s+/gu, ' ').trim()
    return message.length <= 2000 && (minimumText.test(message) || blockerText.test(message))
      ? [{ ...entry, message }]
      : []
  })
  const parents = new Map<Element, Element | undefined>(
    nodes.map(({ node, parent }) => [node, parent])
  )
  const containers = new Set<Element>()
  for (const { node } of candidates) {
    for (
      let parent = parents.get(node);
      parent && !containers.has(parent);
      parent = parents.get(parent)
    ) {
      containers.add(parent)
    }
  }
  return candidates.filter(({ node }) => !containers.has(node))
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

const monetaryAmount = String.raw`((?:€|EUR)\s*)?(\d(?:[\d \u00a0]*\d)?(?:[.,]\d{1,2})?)\s*(€|EUR|euros?)?`
const followingAmount = new RegExp(String.raw`^[^\d€]{0,80}?${monetaryAmount}`, 'iu')
const precedingAmount = new RegExp(
  String.raw`${monetaryAmount}(?=\s*(?:HT|TTC|hors\s+taxes?|(?:excl(?:uding)?|incl(?:uding)?)\.?\s+(?:tax|VAT))?\s*$)`,
  'iu'
)

function money(text: string, beforeMinimum = false) {
  const match = (beforeMinimum ? precedingAmount : followingAmount).exec(text)
  if (!match || (!match[1] && !match[3])) {
    return null
  }
  const cents = parseEuroCents(match[2]!)
  const end = match.index + match[0].length
  const suffix = text.slice(end, end + 30)
  const taxBasis = /^\s*(?:HT|hors\s+taxes?|excl(?:uding)?\.?\s+(?:tax|VAT))\b/iu.test(suffix)
    ? ('HT' as const)
    : /^\s*(?:TTC|incl(?:uding)?\.?\s+(?:tax|VAT))\b/iu.test(suffix)
      ? ('TTC' as const)
      : null
  return cents !== null && cents >= 0 ? { cents, taxBasis } : null
}

function readMinimum(
  message: string,
  sourceUrl: string,
  observedAt: string,
  productIds?: string[]
) {
  const minimum = minimumText.exec(message)
  if (!minimum) {
    return null
  }
  const current = currentText.exec(message)
  const tail = message.slice(
    minimum.index + minimum[0].length,
    current && current.index > minimum.index ? current.index : undefined
  )
  const currentTail = current ? message.slice(current.index + current[0].length) : ''
  const clause = message.split(sentenceBoundary).find((text) => minimumText.test(text)) ?? message
  const scope = readSupplierOrderConditionScope(clause, productIds)
  if (!scope) {
    return null
  }
  const amount = money(message.slice(0, minimum.index), true) ?? money(tail)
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
  const id = `minimum-${createHash('sha256').update(supplierOrderRequirementIdentity(parsed.data)).digest('hex').slice(0, 20)}`
  return { requirement: { ...parsed.data, id }, condition: { ...condition, id } }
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
  const requirements = new Map(
    previousRequirements.map((rule) => [supplierOrderRequirementIdentity(rule), rule])
  )
  const refined = new Set(
    previousRequirements.flatMap((rule) =>
      rule.refinement
        ? [
            supplierOrderRequirementIdentity({
              ...rule,
              scope: { kind: 'unknown', fulfillment: rule.scope.fulfillment }
            })
          ]
        : []
    )
  )
  const observed = new Map<string, PegolottiSupplierOrderCondition>()
  const messages = new Set<string>()
  for (const { message, productIds } of orderMessages(nodes)) {
    const messageKey = JSON.stringify([message, productIds])
    if (messages.has(messageKey)) {
      continue
    }
    messages.add(messageKey)
    const minimum = readMinimum(message, source.href, observedAt, productIds)
    if (minimum && refined.has(supplierOrderRequirementIdentity(minimum.requirement))) {
      // The sourced refinement already covers this sentence and is evaluated on the cart.
      continue
    }
    if (minimum) {
      const key = supplierOrderRequirementIdentity(minimum.requirement)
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
    checkoutPath: readSupplierOrderCheckoutPath(
      nodes.map(({ node }) => node),
      source,
      visibleText
    )
  }
}
