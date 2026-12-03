import type { PropsWithChildren } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { pegolottiBusinessPageTitles } from '@/lib/pegolotti-business-page-titles'
import { ChartNoAxesCombined, ClipboardList, ReceiptText, Store } from 'lucide-react'
import { getPegolottiBusinessPage } from '../../../../shared/pegolotti-business-modules'
import type { PegolottiSupplierRecordsView } from '../../../../shared/pegolotti-supplier-records'
import { PegolottiAgentButton } from './PegolottiAgentButton'
import { PegolottiPageHeader } from './PegolottiPageHeader'

const records = {
  suppliers: { icon: Store, assistant: null },
  prices: {
    icon: ChartNoAxesCombined,
    assistant: { name: 'Agent Veille', prepare: 'preparePriceWatchAssistant' }
  },
  invoices: {
    icon: ReceiptText,
    assistant: { name: 'Agent Factures', prepare: 'prepareInvoicesAssistant' }
  },
  orders: {
    icon: ClipboardList,
    assistant: { name: 'Agent Commandes', prepare: 'prepareOrdersAssistant' }
  }
} as const

export function PegolottiSupplierRecordsHeader({
  api,
  view,
  onOpenChat,
  children
}: PropsWithChildren<{
  api: NonNullable<Window['api']['pegolotti']>
  view: PegolottiSupplierRecordsView
  onOpenChat: () => void
}>): React.JSX.Element {
  const t = useTranslate()
  const title = pegolottiBusinessPageTitles(t)[view]
  const { worldRole } = getPegolottiBusinessPage(view)
  const { icon, assistant } = records[view]
  const prepare = assistant && api[assistant.prepare]
  return (
    <PegolottiPageHeader title={title} icon={icon}>
      {assistant && prepare && (
        <PegolottiAgentButton
          name={assistant.name}
          prepare={prepare}
          role={worldRole}
          onOpened={onOpenChat}
        />
      )}
      {children}
    </PegolottiPageHeader>
  )
}
