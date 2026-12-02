import { createContext } from 'react'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import type { PegolottiBusinessAssistantRole } from '../../../../shared/pegolotti-business-modules'

type SupplierView = { supplierId: PegolottiLiveSupplierId; name: string }

export const PegolottiBusinessWorkspace = createContext<{
  assistantRole?: PegolottiBusinessAssistantRole
  inMainAssistant?: boolean
  assistantDetailContainer?: HTMLElement | null
  assistantOpen: boolean
  closeAssistant: () => void
  reopenAssistant: () => void
  openWorld?: () => void
  openSupplierWorld: (supplier: SupplierView) => void
  onSupplierChanged: () => void
} | null>(null)
