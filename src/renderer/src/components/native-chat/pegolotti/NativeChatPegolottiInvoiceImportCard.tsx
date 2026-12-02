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
  const owner = useNativeChatVisualOwner()
  const mounted = useMountedRef()
  const labelId = useId()
  const active = useAppStore(
    (state) => state.activeOrcaProfileId === source.profileId && !state.orcaProfileSwitching
  )
  const [targets, setTargets] = useState(initialTargets)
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
  const selected = targets?.find(({ supplierId }) => supplierId === selectedId)
  async function request(action: () => Promise<void>, onError: string) {
    if (!current() || pending.current) {
      return
    }
    pending.current = true
    setWorking(true)
    setError(null)
    try {
      await action()
    } catch {
      if (current()) {
        setError(onError)
      }
    } finally {
      pending.current = false
      if (mounted.current) {
        setWorking(false)
      }
    }
  }
  async function chooseSupplier() {
    await request(async () => {
      const result = await actions.invoiceChatImportTargets(source)
      if (current()) {
        setTargets(result)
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
                ? 'PDF importé et transmis à l’analyse.'
                : 'Ce PDF figure déjà dans les factures de ce fournisseur.'}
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
                Ouvrir le PDF importé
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
                Suivre l’analyse dans Factures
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
            {targets?.length ? (
              <div className="space-y-2">
                <Label htmlFor={labelId} className="text-xs">
                  Fournisseur du PDF
                </Label>
                <Select value={selectedId} onValueChange={setSelectedId} disabled={working}>
                  <SelectTrigger id={labelId}>
                    <SelectValue placeholder="Choisir le fournisseur" />
                  </SelectTrigger>
                  <SelectContent>
                    {targets.map((target) => (
                      <SelectItem key={target.supplierId} value={target.supplierId}>
                        {target.supplierName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {selected && (
                  <p className="text-xs text-muted-foreground">
                    {selected.accountRevision
                      ? 'Compte fournisseur associé à ce profil.'
                      : 'Aucun compte fournisseur associé à ce profil.'}
                  </p>
                )}
              </div>
            ) : targets ? (
              <p className="text-sm">Aucun fournisseur accessible ne permet l’import manuel.</p>
            ) : (
              <p className="text-sm">Choisis le fournisseur avant d’importer ce PDF.</p>
            )}
            <div className="flex flex-wrap gap-2">
              {targets?.length ? (
                <Button
                  size="xs"
                  disabled={working || !selected}
                  onClick={() => selected && void confirm(selected)}
                >
                  Confirmer l’import du PDF
                </Button>
              ) : null}
              {(!targets?.length || error) && (
                <Button
                  size="xs"
                  variant={targets ? 'ghost' : 'outline'}
                  disabled={working}
                  onClick={() => void chooseSupplier()}
                >
                  {targets ? 'Actualiser les fournisseurs' : 'Choisir le fournisseur'}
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
