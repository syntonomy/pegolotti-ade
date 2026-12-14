import type { PegolottiService } from '../../../pegolotti'
import {
  PegolottiMobileStatusParams,
  PegolottiWebActivitySubscribeParams,
  PegolottiWebSupplierOverviewParams,
  PegolottiWebSupplierInvoicePdfParams,
  type PegolottiMobileStatus,
  type PegolottiWebActivity
} from '../../../../shared/pegolotti-mobile'
import {
  PEGOLOTTI_WEB_RECORD_PAGE_SIZE as pageSize,
  PegolottiWebCatalogueParams,
  PegolottiWebOrdersParams,
  type PegolottiWebCatalogue,
  type PegolottiWebOrders
} from '../../../../shared/pegolotti-web-records'
import {
  isPegolottiLiveSupplierId,
  pegolottiSupplierName,
  type PegolottiLiveSupplierId,
  type PegolottiOrder
} from '../../../../shared/pegolotti'
import { defineMethod, defineStreamingMethod, type RpcContext } from '../core'
import {
  bindPegolottiWebActivity,
  followPegolottiWebActivity,
  readPegolottiPairedWebActivity
} from './pegolotti-mobile-activity'
import { readPegolottiWebTeamChannels } from './pegolotti-web-team-channels'
import { supplierInvoicePdfFilename } from '../../../pegolotti/supplier-invoice-pdf-filename'

type SupplierAccess = Pick<
  PegolottiService,
  | 'supplierDirectory'
  | 'supplierMobileOverview'
  | 'supplierMobileInvoicePdf'
  | 'mobileOrders'
  | 'commerce'
>
const desktopSuppliers = new WeakMap<RpcContext['runtime'], () => SupplierAccess>()
const desktopProfiles = new WeakMap<RpcContext['runtime'], string>()
const linePreviewSize = 8

function webOrder(order: PegolottiOrder): PegolottiWebOrders['rows'][number] {
  if (!isPegolottiLiveSupplierId(order.supplierId)) {
    throw new Error('Fournisseur non disponible dans le compagnon.')
  }
  return {
    id: order.id,
    supplierId: order.supplierId,
    reference: order.reference.slice(0, 160),
    date: order.orderedOn ?? order.sourceInvoiceIssuedOn ?? null,
    status: order.status?.slice(0, 160) ?? null,
    amountCents: order.totalCents,
    source: order.source ?? 'portal',
    detailsStatus: order.detailsStatus,
    lineCount: order.lines.length,
    lines: order.lines.slice(0, linePreviewSize).map(({ name, quantity, catalogueMatch }) => ({
      name: name.slice(0, 160),
      quantity,
      catalogueMatch: catalogueMatch?.status ?? 'unmatched'
    }))
  }
}

export function bindPegolottiMobileSuppliers(
  runtime: RpcContext['runtime'],
  readProfileSuppliers: () => SupplierAccess,
  profileId?: string,
  readActivity?: () => Promise<PegolottiWebActivity>
): void {
  desktopSuppliers.set(runtime, readProfileSuppliers)
  if (profileId) {
    desktopProfiles.set(runtime, profileId)
  } else {
    desktopProfiles.delete(runtime)
  }
  bindPegolottiWebActivity(runtime, profileId, readActivity)
}

export function matchesPegolottiWebProfile(
  runtime: RpcContext['runtime'],
  profileId: string
): boolean {
  return desktopProfiles.get(runtime) === profileId
}

function supplierAccess(context: RpcContext): SupplierAccess {
  if (
    context.callerScope?.kind !== 'mobile' ||
    context.callerScope.delegated ||
    !context.pairedDeviceId ||
    (context.caller?.kind === 'paired-device' && context.caller.agent)
  ) {
    throw Object.assign(new Error('Appairez ce téléphone directement à Pegolotti ADE.'), {
      code: 'forbidden'
    })
  }
  const read = desktopSuppliers.get(context.runtime)
  if (!read) {
    throw Object.assign(
      new Error('Les fournisseurs sont accessibles depuis le bureau Pegolotti ADE.'),
      {
        code: 'method_not_found'
      }
    )
  }
  return read()
}

function webSupplierAccess(
  context: RpcContext,
  supplierId?: PegolottiLiveSupplierId
): SupplierAccess {
  const caller = context.callerScope
  if (
    caller?.kind !== 'mobile' ||
    !caller.pegolottiWeb ||
    !caller.pegolottiWebProfileId ||
    !matchesPegolottiWebProfile(context.runtime, caller.pegolottiWebProfileId)
  ) {
    throw Object.assign(new Error('Jumelez ce navigateur dans Pegolotti ADE.'), {
      code: 'forbidden'
    })
  }
  const access = supplierAccess(context)
  if (supplierId && !access.supplierDirectory().some(({ id }) => id === supplierId)) {
    throw Object.assign(new Error('Ce fournisseur est indisponible sur le bureau.'), {
      code: 'forbidden'
    })
  }
  return access
}

export const PEGOLOTTI_MOBILE_METHODS = [
  defineMethod({
    name: 'pegolotti.mobile.status',
    permission: 'workspace',
    params: PegolottiMobileStatusParams,
    handler: async (_params, context): Promise<PegolottiMobileStatus> => {
      const access = supplierAccess(context)
      const profileId =
        context.callerScope?.kind === 'mobile' &&
        context.callerScope.pegolottiWeb &&
        context.callerScope.pegolottiWebProfileId
      const activity = profileId
        ? await readPegolottiPairedWebActivity(context.runtime, profileId)
        : undefined
      const inWebProfile = profileId && matchesPegolottiWebProfile(context.runtime, profileId)
      const teamChannels = inWebProfile
        ? readPegolottiWebTeamChannels(context.runtime.bots.list())
        : []
      return {
        ...(activity && { activity, activityStreaming: true }),
        ...(teamChannels.length > 0 && { teamChannels }),
        ...(inWebProfile && {
          suppliers: access
            .supplierDirectory()
            .map(({ id, name }) => ({ id, name: name.slice(0, 160) }))
        })
      }
    }
  }),
  defineStreamingMethod({
    name: 'pegolotti.web.activity.subscribe',
    permission: 'workspace',
    params: PegolottiWebActivitySubscribeParams,
    handler: async (_params, context, emit) => {
      webSupplierAccess(context)
      const profileId =
        context.callerScope?.kind === 'mobile' && context.callerScope.pegolottiWebProfileId
      if (!profileId) {
        throw Object.assign(new Error('Jumelage Pegolotti requis.'), { code: 'forbidden' })
      }
      return followPegolottiWebActivity(context, profileId, emit)
    }
  }),
  defineMethod({
    name: 'pegolotti.web.supplier.overview',
    permission: 'workspace',
    params: PegolottiWebSupplierOverviewParams,
    handler: ({ supplierId, ...offsets }, context) =>
      webSupplierAccess(context, supplierId).supplierMobileOverview(supplierId, offsets)
  }),
  defineMethod({
    name: 'pegolotti.web.supplier.invoicePdf',
    permission: 'workspace',
    params: PegolottiWebSupplierInvoicePdfParams,
    handler: async ({ supplierId, invoiceId, offset }, context) => {
      const access = webSupplierAccess(context, supplierId)
      const chunk = await access.supplierMobileInvoicePdf(supplierId, invoiceId, offset)
      const name = pegolottiSupplierName(supplierId, access.supplierDirectory())
      return { ...chunk, filename: supplierInvoicePdfFilename(name, invoiceId) }
    }
  }),
  defineMethod({
    name: 'pegolotti.web.orders',
    permission: 'workspace',
    params: PegolottiWebOrdersParams,
    handler: async ({ supplierId, offset }, context): Promise<PegolottiWebOrders> => {
      const orders = await webSupplierAccess(context, supplierId).mobileOrders(
        supplierId,
        offset,
        pageSize + 1
      )
      return {
        rows: orders.slice(0, pageSize).map(webOrder),
        nextOffset: orders.length > pageSize ? offset + pageSize : null
      }
    }
  }),
  defineMethod({
    name: 'pegolotti.web.catalogue',
    permission: 'workspace',
    params: PegolottiWebCatalogueParams,
    handler: async ({ supplierId, query, offset }, context): Promise<PegolottiWebCatalogue> => {
      const { products, total } = await webSupplierAccess(context, supplierId).commerce.list(
        supplierId,
        query,
        offset,
        pageSize
      )
      return {
        rows: products.map((product) => ({
          id: product.id,
          name: product.name.slice(0, 160),
          reference: product.reference?.slice(0, 160),
          category: product.category?.slice(0, 160),
          brand: product.brand?.slice(0, 160),
          packaging: product.packaging?.slice(0, 160),
          variant: product.variant?.slice(0, 160),
          unit: product.unit?.slice(0, 160),
          amountCents: product.amountCents,
          taxBasis: product.taxBasis,
          promotion: product.promotion,
          availability: product.availability,
          observedAt: product.observedAt
        })),
        nextOffset: offset + pageSize < total ? offset + pageSize : null,
        total
      }
    }
  })
] as const
