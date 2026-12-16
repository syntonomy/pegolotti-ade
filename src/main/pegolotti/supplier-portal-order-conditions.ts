import { connectorRouteAddress } from '../../shared/pegolotti-connector-linked-site'
import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import type { PegolottiSupplierOrderCondition } from '../../shared/pegolotti-supplier-order-conditions'
import {
  supplierOrderConditionRequirement,
  supplierOrderRequirementIdentity,
  type PegolottiSupplierOrderRequirement
} from '../../shared/pegolotti-supplier-order-requirements'
import { readConnectorProgramOrderConditions } from './connector-program-order-conditions'
import { readSupplierOrderConditions } from './supplier-order-condition-reader'
import { requireSupplierResponse } from './declarative-supplier-response'
import { SupplierOrderConditionsNotRetrievedError } from './supplier-order-condition-failure'
import { connectorProgramFailureDiagnostic } from './connector-program-failure-diagnostic'

export type SupplierOrderPortalConfiguration =
  | PegolottiConnectorManifest
  | {
      version?: undefined
      origin: string
      routes: { cart: string }
      checkout?: PegolottiConnectorManifest['checkout']
      orderRequirements?: readonly PegolottiSupplierOrderRequirement[]
    }

export function supplierOrderCartPath(manifest: SupplierOrderPortalConfiguration) {
  const cartPath =
    (manifest.checkout?.state === 'supported' && manifest.checkout.cartPath) || manifest.routes.cart
  if (cartPath && manifest.version === 1 && cartPath === manifest.routes.cart) {
    return manifest.prestashopCart
      ? `${cartPath}?action=show`
      : connectorRouteAddress(manifest, 'cart', cartPath)
  }
  return cartPath
}

function unverifiedCondition(sourceUrl: string, message: string): PegolottiSupplierOrderCondition {
  return {
    id: 'order-conditions-unverified',
    kind: 'portal-blocker',
    scope: { kind: 'unknown' },
    observedAt: new Date().toISOString(),
    sourceUrl,
    blocksCheckout: false,
    message
  }
}

// A program that throws on wording it does not recognize reports an unknown condition, not a broken cart.
async function readProgramOrderConditions(
  ...args: Parameters<typeof readConnectorProgramOrderConditions>
): Promise<PegolottiSupplierOrderCondition[] | 'unrecognized' | undefined> {
  try {
    return await readConnectorProgramOrderConditions(...args)
  } catch (error) {
    if (connectorProgramFailureDiagnostic(error) === 'program-execution-failed') {
      return 'unrecognized'
    }
    throw error
  }
}

export function createSupplierOrderConditionReader(
  manifest: SupplierOrderPortalConfiguration,
  transport: Parameters<typeof readConnectorProgramOrderConditions>[1],
  requireAccount: (account: string) => Promise<void>
) {
  let requirements = manifest.orderRequirements ?? []
  let account: string | undefined
  let checkoutPath: string | undefined
  let cached: { key: string; until: number; pending: Promise<PegolottiSupplierCart> } | undefined
  const path = supplierOrderCartPath(manifest)

  async function read(cart: PegolottiSupplierCart, accountKey: string) {
    if (!path) {
      return cart
    }
    await requireAccount(accountKey)
    if (account !== accountKey) {
      account = accountKey
      requirements = manifest.orderRequirements ?? []
      checkoutPath = undefined
      cached = undefined
    }
    const key = JSON.stringify([accountKey, cart])
    if (cached?.key === key && cached.until > Date.now()) {
      return cached.pending
    }
    const pending = (async () => {
      const sourceUrl = new URL(path, manifest.origin).href
      const programmed =
        manifest.version === 1
          ? await readProgramOrderConditions(manifest, transport, cart, path)
          : undefined
      if (programmed === 'unrecognized') {
        await requireAccount(accountKey)
        const retained = readSupplierOrderConditions('', sourceUrl, cart, requirements).conditions
        const conditions = [
          ...(cart.orderConditions ?? []),
          ...retained,
          unverifiedCondition(
            sourceUrl,
            'Une condition de commande affichée par le fournisseur n’est pas reconnue. Vérifiez-la dans son panier.'
          )
        ]
        return {
          ...cart,
          orderConditions: [...new Map(conditions.map((rule) => [rule.id, rule])).values()]
        }
      }
      if (programmed) {
        await requireAccount(accountKey)
        const inherited = readSupplierOrderConditions('', sourceUrl, cart, requirements).conditions
        const nextRequirements = new Map(
          requirements.map((rule) => [supplierOrderRequirementIdentity(rule), rule])
        )
        const identities = new Set<string>()
        const normalized = programmed.map((condition) => {
          const rule = supplierOrderConditionRequirement(condition)
          if (!rule) {
            return condition
          }
          const key = supplierOrderRequirementIdentity(rule)
          identities.add(key)
          const id = nextRequirements.get(key)?.id ?? rule.id
          nextRequirements.set(key, { ...rule, id })
          return { ...condition, id }
        })
        const missing = inherited.flatMap((condition) => {
          const rule = supplierOrderConditionRequirement(condition)
          return condition.blocksCheckout &&
            rule &&
            !identities.has(supplierOrderRequirementIdentity(rule))
            ? [rule]
            : []
        })
        if (missing.length) {
          throw new SupplierOrderConditionsNotRetrievedError(missing)
        }
        requirements = [...nextRequirements.values()]
        const retained = readSupplierOrderConditions('', sourceUrl, cart, requirements).conditions
        const conditions = [...retained, ...(cart.orderConditions ?? []), ...normalized]
        return {
          ...cart,
          orderConditions: [...new Map(conditions.map((rule) => [rule.id, rule])).values()]
        }
      }
      if (manifest.version === 1 && !manifest.prestashopCart && !transport.readRenderedDocument) {
        const observed = readSupplierOrderConditions('', sourceUrl, cart, requirements)
        return {
          ...cart,
          orderConditions: [...(cart.orderConditions ?? []), ...observed.conditions]
        }
      }
      let html = ''
      let unavailable = false
      try {
        if (transport.readRenderedDocument) {
          html = await transport.readRenderedDocument(path)
        } else {
          const response = await transport.read(path)
          requireSupplierResponse(response)
          if (
            response.url !== sourceUrl ||
            !/^text\/html\b/iu.test(response.headers.get('content-type') ?? '')
          ) {
            throw new Error('Le panier fournisseur n’a pas confirmé le document attendu.')
          }
          html = await response.text()
        }
      } catch {
        unavailable = true
      }
      await requireAccount(accountKey)
      const observed = readSupplierOrderConditions(html, sourceUrl, cart, requirements)
      requirements = observed.requirements
      checkoutPath = observed.checkoutPath ?? checkoutPath
      const conditions = [...(cart.orderConditions ?? []), ...observed.conditions]
      if (unavailable) {
        conditions.push(
          unverifiedCondition(
            sourceUrl,
            'Les conditions de commande doivent être vérifiées dans le panier du fournisseur.'
          )
        )
      }
      return {
        ...cart,
        orderConditions: [...new Map(conditions.map((rule) => [rule.id, rule])).values()]
      }
    })()
    cached = { key, until: Date.now() + 15_000, pending }
    try {
      return await pending
    } catch (error) {
      if (cached?.pending === pending) {
        cached = undefined
      }
      throw error
    }
  }
  return { read, checkoutPath: () => checkoutPath }
}
