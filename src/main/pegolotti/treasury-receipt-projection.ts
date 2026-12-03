import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiBasketReceipt,
  PegolottiBasketReceiptTarget
} from '../../shared/pegolotti-basket-receipt'
import type { PegolottiTreasuryProjectionView } from '../../shared/pegolotti-treasury-projection'

export type TreasuryReceiptAuthority = {
  profileId: string
  isCurrent(): boolean
} & (
  | { source: 'screen' }
  | { source: 'assistant'; canReadSupplier(supplierId: PegolottiLiveSupplierId): boolean }
)

type TreasuryReceiptSources = {
  findReceipt(
    receiptId: string
  ): PegolottiBasketReceipt | null | Promise<PegolottiBasketReceipt | null>
  readDraftRevision(): string | Promise<string>
  readCommercialRevision(): Promise<string>
}

function suppliersInReceipt(receipt: PegolottiBasketReceipt): PegolottiLiveSupplierId[] {
  const { result } = receipt
  const suppliers = new Set<PegolottiLiveSupplierId>()
  if ('suppliers' in result) {
    for (const { supplierId } of result.suppliers) {
      suppliers.add(supplierId)
    }
    for (const { supplierId } of result.lines) {
      suppliers.add(supplierId)
    }
  }
  if (result.treasuryProjection?.status === 'checked') {
    for (const { supplierId } of result.treasuryProjection.cashFlowsHt ?? []) {
      suppliers.add(supplierId)
    }
  }
  return [...suppliers]
}

export async function readPegolottiTreasuryReceiptProjection(
  target: PegolottiBasketReceiptTarget,
  authority: TreasuryReceiptAuthority,
  sources: TreasuryReceiptSources
): Promise<PegolottiTreasuryProjectionView> {
  const assertCurrent = () => {
    if (authority.profileId !== target.profileId || !authority.isCurrent()) {
      throw new Error('Le profil ou les droits de lecture ont changé.')
    }
  }
  assertCurrent()
  const receipt = await sources.findReceipt(target.receiptId)
  assertCurrent()
  const projection = receipt?.result.treasuryProjection
  if (!receipt || receipt.receiptId !== target.receiptId || !projection) {
    return { status: 'unavailable' }
  }

  const suppliers = authority.source === 'assistant' ? suppliersInReceipt(receipt) : []
  const allowed = () =>
    authority.source === 'screen' ||
    suppliers.every(
      (supplierId) => isPegolottiLiveSupplierId(supplierId) && authority.canReadSupplier(supplierId)
    )
  if (!allowed()) {
    return { status: 'unavailable' }
  }
  const draftRevision = await sources.readDraftRevision()
  const revision =
    draftRevision === receipt.draftRevision ? await sources.readCommercialRevision() : null
  assertCurrent()
  const current =
    revision === receipt.commercialRevision &&
    (await sources.readDraftRevision()) === receipt.draftRevision
  assertCurrent()
  if (!allowed()) {
    return { status: 'unavailable' }
  }
  return {
    status: current ? 'current' : 'historical',
    calculatedAt: receipt.calculatedAt,
    projection
  }
}
