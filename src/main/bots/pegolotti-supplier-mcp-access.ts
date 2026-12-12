import { withPegolottiDatabaseAuthority } from '../pegolotti/database-worker/pegolotti-database-authority'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  readPegolottiSupplierChatResult,
  type PegolottiSupplierChatResult
} from '../../shared/pegolotti-supplier-chat'
import { pegolottiToolFailure, PegolottiToolRefusal } from './pegolotti-tool-failure'

type PegolottiToolOutput = {
  content: { type: 'text'; text: string }[]
  structuredContent?: { pegolottiSupplierResult: PegolottiSupplierChatResult }
  isError?: true
}

export function pegolottiToolResult(data: unknown, card?: unknown): PegolottiToolOutput {
  const result = readPegolottiSupplierChatResult(card)
  return {
    content: [{ type: 'text', text: JSON.stringify(data) }],
    ...(result && { structuredContent: { pegolottiSupplierResult: result } })
  }
}

export function pegolottiToolReader<Service>(
  getService: () => Service,
  canRead: (supplier: PegolottiLiveSupplierId) => boolean
) {
  return async <T>(
    supplier: PegolottiLiveSupplierId | undefined,
    operation: (service: Service, isCurrent: () => boolean) => T | Promise<T>,
    card?: (result: T) => unknown,
    requiresAccess = true
  ): Promise<PegolottiToolOutput> => {
    const name = supplier ? 'ce fournisseur' : 'Mon magasin'
    const allowed = () => !supplier || !requiresAccess || canRead(supplier)
    const changed = () =>
      new PegolottiToolRefusal('access_changed', 'Le profil ou les droits de cet agent ont changé.')
    try {
      if (!allowed()) {
        throw new PegolottiToolRefusal(
          'access_missing',
          `La lecture de ${name} n’est pas autorisée pour cet agent.`
        )
      }
      const service = getService()
      const isCurrent = () => allowed() && service === getService()
      const result = await withPegolottiDatabaseAuthority(
        () => {
          if (!isCurrent()) {
            throw changed()
          }
        },
        () => operation(service, isCurrent)
      )
      if (!isCurrent()) {
        throw changed()
      }
      return pegolottiToolResult(result, card?.(result))
    } catch (error) {
      return { ...pegolottiToolResult(pegolottiToolFailure(error)), isError: true }
    }
  }
}
