import { useEffect, useId, useRef, useState } from 'react'
import { requestNativeChatComposerFocus } from '@/components/native-chat/composer/focus/native-chat-composer-focus-intent'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { openPegolottiConversation } from '@/lib/agent-session/open/open-pegolotti-conversation'
import { useAppStore } from '@/store'
import { structuredAgentSessionTabId } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import {
  invoicePagesForAssistedReading,
  PEGOLOTTI_ASSISTED_INVOICE_PAGE_LIMIT,
  prepareAssistedInvoiceDraft
} from './pegolotti-assisted-invoice-draft'

type DraftRequest = Omit<Parameters<typeof prepareAssistedInvoiceDraft>[0], 'pages' | 'signal'>

export function PegolottiInvoiceAssistedReading({
  onOpened,
  ...request
}: DraftRequest & { onOpened: () => void }): React.JSX.Element {
  const [selection, setSelection] = useState('')
  const [phase, setPhase] = useState<'idle' | 'preparing' | 'prepared'>('idle')
  const [notice, setNotice] = useState<string | null>(null)
  const pending = useRef<AbortController | null>(null)
  const selectionId = useId()
  const { profileId, supplierId, invoiceId, sourceHash } = request.source
  const pages = invoicePagesForAssistedReading(selection, request.pdf.numPages)

  useEffect(() => {
    const stop = useAppStore.subscribe((state) => {
      if (state.orcaProfileSwitching || state.activeOrcaProfileId !== profileId) {
        pending.current?.abort()
      }
    })
    return () => {
      pending.current?.abort()
      stop()
    }
  }, [profileId, supplierId, invoiceId, sourceHash, request.pdf])

  async function prepare(): Promise<void> {
    if (!pages || pending.current || phase === 'prepared') {
      return
    }
    const attempt = new AbortController()
    pending.current = attempt
    setPhase('preparing')
    setNotice(null)
    try {
      const destination = await prepareAssistedInvoiceDraft({
        ...request,
        pages,
        signal: attempt.signal
      })
      if (attempt.signal.aborted) {
        return
      }
      setPhase('prepared')
      await openPegolottiConversation({
        ...destination,
        profileId,
        target: { kind: 'local' },
        displayName: 'Agent Factures',
        onOpened: () => {
          if (!attempt.signal.aborted) {
            onOpened()
            requestNativeChatComposerFocus(structuredAgentSessionTabId(destination.sessionId), {
              revealDraft: true
            })
          }
        }
      })
    } catch (error) {
      if (!attempt.signal.aborted) {
        setPhase('idle')
        setNotice(error instanceof Error ? error.message : 'Le brouillon n’a pas pu être préparé.')
      }
    } finally {
      if (pending.current === attempt) {
        pending.current = null
      }
    }
  }

  return (
    <section
      aria-label="Relecture assistée"
      className="space-y-2 border-t border-border pt-3 text-sm"
    >
      <label htmlFor={selectionId} className="font-medium">
        Pages à relire avec l’Agent Factures
      </label>
      <p id={`${selectionId}-hint`} className="text-xs text-muted-foreground">
        Choisis jusqu’à {PEGOLOTTI_ASSISTED_INVOICE_PAGE_LIMIT} pages entre 1 et{' '}
        {request.pdf.numPages}, séparées par des virgules. Elles seront jointes au brouillon avant
        l’envoi.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={selectionId}
          aria-describedby={`${selectionId}-hint`}
          autoComplete="off"
          className="max-w-36"
          value={selection}
          placeholder={request.pdf.numPages === 1 ? '1' : '1, 2'}
          disabled={phase !== 'idle'}
          onChange={(event) => setSelection(event.target.value)}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={!pages || phase !== 'idle'}
          onClick={() => void prepare()}
        >
          {phase === 'preparing' ? 'Préparation…' : 'Préparer le brouillon'}
        </Button>
        {phase === 'preparing' && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              pending.current?.abort()
              pending.current = null
              setPhase('idle')
            }}
          >
            Annuler la préparation
          </Button>
        )}
      </div>
      {notice && (
        <p role="alert" className="text-xs text-destructive">
          {notice}
        </p>
      )}
      {phase === 'prepared' && (
        <p role="status">Le brouillon est prêt dans la conversation de l’Agent Factures.</p>
      )}
    </section>
  )
}
