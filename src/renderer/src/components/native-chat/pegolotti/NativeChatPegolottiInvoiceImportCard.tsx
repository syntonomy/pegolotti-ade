import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useId, useRef, useState } from 'react'
import { ReceiptText } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { PegolottiInvoicePreview } from '@/components/pegolotti/PegolottiInvoicePreview'
import { usePegolottiInvoiceOpening } from '@/components/pegolotti/use-pegolotti-invoice-opening'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store'
import type {
  InvoiceChatImportApi,
  InvoiceChatImportCandidate,
  InvoiceChatImportReceipt,
  InvoiceChatImportTarget
} from '../../../../../shared/pegolotti-invoice-chat-import'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'
import { useTranslate } from '@/i18n/use-translate'

type PreviewApi = Pick<NonNullable<Window['api']['pegolotti']>, 'readInvoicePdf'>

export function NativeChatPegolottiInvoiceImportCard({
  source,
  actions,
  api,
  initialTargets
}: {
  source: InvoiceChatImportCandidate
  actions: InvoiceChatImportApi
  api: PreviewApi
  initialTargets?: InvoiceChatImportTarget[]
}): React.JSX.Element | null {
  const t = useTranslate()
  const owner = useNativeChatVisualOwner()
  const mounted = useMountedRef()
  const labelId = useId()
  const active = useAppStore(
    (state) => state.activeOrcaProfileId === source.profileId && !state.orcaProfileSwitching
  )
  const [supplierOptions, setSupplierOptions] = useState(initialTargets)
  const [selectedId, setSelectedId] = useState('')
  const [receipt, setReceipt] = useState<InvoiceChatImportReceipt>()
  const [error, setError] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const pending = useRef(false)
  const exactOwner =
    owner?.target.kind === 'local' &&
    owner.sessionId === source.sessionId &&
    owner.worktreeId === source.workspaceId
  const current = () => {
    const state = useAppStore.getState()
    return (
      mounted.current &&
      exactOwner &&
      !state.orcaProfileSwitching &&
      state.activeOrcaProfileId === source.profileId
    )
  }
  const {
    openInvoice,
    invoicePreview,
    openingInvoice,
    invoiceError,
    closeInvoicePreview,
    restoreInvoiceFocus
  } = usePegolottiInvoiceOpening({
    readInvoicePdf(id) {
      if (!receipt || receipt.invoiceId !== id || !current()) {
        throw new Error('La preuve de l’import n’est plus disponible.')
      }
      const { profileId, supplierId, invoiceId, sourceHash } = receipt
      return api.readInvoicePdf(id, { profileId, supplierId, invoiceId, sourceHash })
    }
  })
  const selected = supplierOptions?.find(({ supplierId }) => supplierId === selectedId)
  async function request(action: () => Promise<void>, onError: string) {
    if (!current() || pending.current) {
      return
    }
    pending.current = true
    setWorking(true)
    setError(null)
    await finishPegolottiAction(
      async () => {
        try {
          await action()
        } catch {
          if (current()) {
            setError(onError)
          }
        }
      },
      () => {
        pending.current = false
        if (mounted.current) {
          setWorking(false)
        }
      }
    )
  }
  async function chooseSupplier() {
    await request(async () => {
      const result = await actions.invoiceChatImportTargets(source)
      if (current()) {
        setSupplierOptions(result)
        setSelectedId('')
      }
    }, 'Le PDF joint ou les fournisseurs ne sont plus accessibles. Réessaie depuis ce message.')
  }
  async function confirm(target: InvoiceChatImportTarget) {
    await request(async () => {
      const result = await actions.confirmInvoiceChatImport({
        source,
        supplierId: target.supplierId,
        accountRevision: target.accountRevision
      })
      if (
        result.profileId !== source.profileId ||
        result.supplierId !== target.supplierId ||
        result.sourceHash !== source.sourceHash
      ) {
        throw new Error('Le reçu d’import ne correspond pas au PDF joint.')
      }
      if (current()) {
        setReceipt(result)
      }
    }, 'Impossible d’importer ce PDF. Actualise les fournisseurs et vérifie ton choix.')
  }
  if (!active || !exactOwner) {
    return null
  }
  return (
    <Card className="gap-0 border-border py-0 shadow-none">
      <CardHeader className="flex items-center gap-2.5 border-b px-4 py-3">
        <ReceiptText aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <h2 className="text-sm font-semibold wrap-anywhere">{source.fileName}</h2>
      </CardHeader>
      <CardContent className="space-y-3 px-4 py-3">
        {receipt ? (
          <>
            <p role="status" className="text-sm">
              {receipt.status === 'imported'
                ? t('pegolotti.invoices.389ec6777858', 'PDF imported and sent for analysis.')
                : t(
                    'pegolotti.invoices.13e716c40efc',
                    "This PDF is already in this supplier's invoices."
                  )}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="xs"
                variant="outline"
                disabled={openingInvoice !== null}
                onClick={() =>
                  void openInvoice(receipt.invoiceId, 'invoice', undefined, receipt.supplierId)
                }
              >
                {t('pegolotti.invoices.1c243f2f293e', 'Open imported PDF')}
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  if (current()) {
                    requestPegolottiNavigation({
                      destination: 'invoices',
                      supplierId: receipt.supplierId
                    })
                  }
                }}
              >
                {t('pegolotti.invoices.43347245d24e', 'Track analysis in Invoices')}
              </Button>
            </div>
            <PegolottiInvoicePreview
              invoice={invoicePreview}
              title={source.fileName}
              api={{}}
              onClose={closeInvoicePreview}
              onRestoreFocus={restoreInvoiceFocus}
            />
          </>
        ) : (
          <>
            {supplierOptions?.length ? (
              <div className="space-y-2">
                <Label htmlFor={labelId} className="text-xs">
                  {t('pegolotti.invoices.42cfbcc9b807', 'PDF supplier')}
                </Label>
                <Select value={selectedId} onValueChange={setSelectedId} disabled={working}>
                  <SelectTrigger id={labelId}>
                    <SelectValue
                      placeholder={t('pegolotti.invoices.f10e5ffc30ba', 'Choose supplier')}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {supplierOptions.map((target) => (
                      <SelectItem key={target.supplierId} value={target.supplierId}>
                        {target.supplierName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {selected && (
                  <p className="text-xs text-muted-foreground">
                    {selected.accountRevision
                      ? t(
                          'pegolotti.invoices.d0c4d2a86d7b',
                          'Supplier account linked to this profile.'
                        )
                      : t(
                          'pegolotti.invoices.de5fabc5c163',
                          'No supplier accounts linked to this profile.'
                        )}
                  </p>
                )}
              </div>
            ) : supplierOptions ? (
              <p className="text-sm">
                {t(
                  'pegolotti.invoices.674e00957ecd',
                  'No accessible supplier supports manual import.'
                )}
              </p>
            ) : (
              <p className="text-sm">
                {t(
                  'pegolotti.invoices.380f2064b32e',
                  'Choose the supplier before importing this PDF.'
                )}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {supplierOptions?.length ? (
                <Button
                  size="xs"
                  disabled={working || !selected}
                  onClick={() => selected && void confirm(selected)}
                >
                  {t('pegolotti.invoices.a0fe07238761', 'Confirm PDF import')}
                </Button>
              ) : null}
              {(!supplierOptions?.length || error) && (
                <Button
                  size="xs"
                  variant={supplierOptions ? 'ghost' : 'outline'}
                  disabled={working}
                  onClick={() => void chooseSupplier()}
                >
                  {supplierOptions
                    ? t('pegolotti.invoices.870565fa34eb', 'Refresh suppliers')
                    : t('pegolotti.invoices.f10e5ffc30ba', 'Choose supplier')}
                </Button>
              )}
            </div>
          </>
        )}
        {(error || invoiceError) && (
          <p role="alert" className="text-xs text-destructive">
            {error ?? invoiceError}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
