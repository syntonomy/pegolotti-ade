import { withPegolottiDatabaseAuthority } from '../pegolotti/database-worker/pegolotti-database-authority'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  readPegolottiSupplierChatResult,
  type PegolottiSupplierChatResult
} from '../../shared/pegolotti-supplier-chat'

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
    try {
      if (!allowed()) {
        return {
          ...pegolottiToolResult(
            `Autorise la lecture de ${name} dans le menu de l’assistant pour consulter ce compte.`
          ),
          isError: true
        }
      }
      const service = getService()
      const isCurrent = () => allowed() && service === getService()
      const result = await withPegolottiDatabaseAuthority(
        () => {
          if (!isCurrent()) {
            throw new Error('Le profil ou les droits de cet agent ont changé.')
          }
        },
        () => operation(service, isCurrent)
      )
      if (!isCurrent()) {
        throw new Error('Le profil ou les droits de cet agent ont changé.')
      }
      return pegolottiToolResult(result, card?.(result))
    } catch (error) {
      console.warn('[pegolotti-tools] Lecture métier indisponible', error)
      return {
        ...pegolottiToolResult(`Les données de ${name} sont indisponibles pour cet agent.`),
        isError: true
      }
    }
  }
}
