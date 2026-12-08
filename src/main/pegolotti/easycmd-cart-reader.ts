import type { Element } from 'hast'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import { easyCmdCataloguePaths, readEasyCmdAccount } from './easycmd-catalogue-reader'
import { parseConnectorHtml } from './declarative-supplier-response'
import { SupplierPortalContractError } from './supplier-failure-log'
import { attribute, elements, hasClass, textContent } from './supplier-html'

export const easyCmdCartPaths = {
  add: '/Home/addArticleToCommande',
  quantity: '/Home/ChangeArticleQuantite',
  discard: '/Home/SupprimerCommande'
} as const

export type EasyCmdDraftControl = {
  line: PegolottiSupplierCart['lines'][number]
  priceHt: number
  conditionnement: number
  unit: string | null
}

export function easyCmdDraftId(value: unknown): string | null {
  return typeof value === 'string' &&
    /^[1-9]\d{0,15}$/u.test(value) &&
    Number.isSafeInteger(Number(value))
    ? value
    : null
}

export function isEasyCmdDraftReadUrl(url: URL): boolean {
  return (
    url.pathname === easyCmdCataloguePaths.preparation &&
    !url.hash &&
    (!url.search ||
      (url.searchParams.size === 1 && easyCmdDraftId(url.searchParams.get('idCommande')) !== null))
  )
}

export function easyCmdDraftPath(draftId: string | null): string {
  return `${easyCmdCataloguePaths.preparation}${draftId ? `?idCommande=${draftId}` : ''}`
}

function invalidDraft(): never {
  throw new SupplierPortalContractError(
    'Le brouillon Easy CMD n’est plus modifiable ou son formulaire n’a pas été reconnu.'
  )
}

function number(value: string | null): number {
  if (!value || !/^\d+(?:[.,]\d{1,6})?$/u.test(value.trim())) {
    return invalidDraft()
  }
  const parsed = Number(value.trim().replace(',', '.'))
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : invalidDraft()
}

function inputValue(row: Element, name: string): string | null {
  const [input, ...others] = elements(
    row,
    (node) => node.tagName === 'input' && attribute(node, 'name') === name
  )
  return input && !others.length ? attribute(input, 'value') : invalidDraft()
}

function readControl(row: Element, input: Element): EasyCmdDraftControl {
  const id = easyCmdDraftId(attribute(input, 'data-code')?.trim())
  const name = attribute(input, 'name')
  const prefix = name?.match(/^(\[\d+\])\.qte$/u)?.[1]
  if (
    !id ||
    !prefix ||
    input.properties.disabled === true ||
    input.properties.readOnly === true ||
    attribute(input, 'data-lot')?.trim() ||
    inputValue(row, `${prefix}.article_code`) !== id
  ) {
    return invalidDraft()
  }
  const quantity = number(attribute(input, 'value'))
  if (!Number.isSafeInteger(quantity) || quantity > 10_000) {
    return invalidDraft()
  }
  const [label, ...otherLabels] = elements(
    row,
    (node) => node.tagName === 'div' && hasClass(node, 'libelle')
  )
  const priceHt = number(inputValue(row, `${prefix}.prixHT`))
  const conditionnement = number(inputValue(row, `${prefix}.conditionnement`))
  const unit = inputValue(row, `${prefix}.unite`)?.trim() || null
  const [price, ...otherPrices] = elements(row, (node) => hasClass(node, 'article_prix'))
  const [total, ...otherTotals] = elements(row, (node) => hasClass(node, 'prix_total'))
  const displayedCents = price ? Math.round(number(textContent(price)) * 100) : null
  const totalCents = quantity > 0 && total ? Math.round(number(textContent(total)) * 100) : 0
  if (
    !label ||
    !textContent(label) ||
    otherLabels.length ||
    conditionnement <= 0 ||
    !price ||
    otherPrices.length ||
    (displayedCents !== Math.round(priceHt * 100) &&
      displayedCents !== Math.round(priceHt * conditionnement * 100)) ||
    !total ||
    otherTotals.length ||
    (quantity > 0 &&
      Math.abs(totalCents - Math.round(priceHt * conditionnement * quantity * 100)) > 1)
  ) {
    return invalidDraft()
  }
  return {
    line: { id, productId: id, name: textContent(label), quantity, amountCents: totalCents },
    priceHt,
    conditionnement,
    unit
  }
}

export function readEasyCmdDraftForm(html: string, page: URL, supplierId: PegolottiLiveSupplierId) {
  if (!isEasyCmdDraftReadUrl(page)) {
    return invalidDraft()
  }
  const document = parseConnectorHtml(html)
  const account = readEasyCmdAccount(document, page.origin)
  const [form, ...otherForms] = elements(
    document,
    (node) => node.tagName === 'form' && attribute(node, 'id') === 'passerCommandeForm'
  )
  if (
    !form ||
    otherForms.length ||
    attribute(form, 'method')?.toLowerCase() !== 'post' ||
    URL.parse(attribute(form, 'action') ?? '', page)?.href !==
      new URL(easyCmdCataloguePaths.preparation, page).href
  ) {
    return invalidDraft()
  }
  const [final, ...otherFinals] = elements(
    form,
    (node) => node.tagName === 'button' && attribute(node, 'name') === 'validerCmdBtn'
  )
  const [save, ...otherSaves] = elements(
    form,
    (node) =>
      node.tagName === 'button' &&
      attribute(node, 'name') === 'saveCmdBtn' &&
      attribute(node, 'type') === 'submit'
  )
  const [display, ...otherDisplays] = elements(
    form,
    (node) => attribute(node, 'id') === 'idCommande_text'
  )
  const rawId = inputValue(form, 'idCommande')
  const draftId = rawId === '0' ? null : easyCmdDraftId(rawId)
  const displayId = display && attribute(display, 'value')
  if (
    !final ||
    !save ||
    otherSaves.length ||
    otherFinals.length ||
    !['submit', null].includes(attribute(final, 'type')) ||
    !display ||
    otherDisplays.length ||
    (rawId !== '0' && !draftId) ||
    displayId !== `CM${draftId ? draftId.padStart(6, '0') : '000000'}` ||
    (page.searchParams.get('idCommande') ?? null) !== draftId
  ) {
    return invalidDraft()
  }
  const [table, ...otherTables] = elements(
    form,
    (node) => node.tagName === 'table' && hasClass(node, 'tableDesArticles')
  )
  if (!table || otherTables.length) {
    return invalidDraft()
  }
  const controls = new Map<string, EasyCmdDraftControl>()
  const rows = elements(table, (node) => node.tagName === 'tr')
  for (const row of rows) {
    const inputs = elements(
      row,
      (node) => node.tagName === 'input' && hasClass(node, 'inputQuantity')
    )
    if (!inputs.length) {
      if (elements(row, (node) => node.tagName === 'td' || node.tagName === 'input').length) {
        return invalidDraft()
      }
      continue
    }
    if (inputs.length !== 1) {
      return invalidDraft()
    }
    const control = readControl(row, inputs[0]!)
    if (controls.has(control.line.id)) {
      return invalidDraft()
    }
    controls.set(control.line.id, control)
  }
  const lines = [...controls.values()]
    .map(({ line }) => line)
    .filter(({ quantity }) => quantity > 0)
  if (!draftId && lines.length) {
    return invalidDraft()
  }
  const cart: PegolottiSupplierCart = {
    supplierId,
    lines,
    totalCents: lines.reduce((sum, line) => sum + line.amountCents!, 0),
    totalTaxBasis: 'HT'
  }
  return { ...account, draftId, cart, controls }
}

export type EasyCmdDraftForm = ReturnType<typeof readEasyCmdDraftForm>
