import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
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
import { useTranslate } from '@/i18n/use-translate'

type DraftRequest = Omit<Parameters<typeof prepareAssistedInvoiceDraft>[0], 'pages' | 'signal'>

export function PegolottiInvoiceAssistedReading({
  onOpened,
  ...request
}: DraftRequest & { onOpened: () => void }): React.JSX.Element {
  const t = useTranslate()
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
    return await finishPegolottiAction(
      async () => {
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
            setNotice(
              error instanceof Error ? error.message : 'Le brouillon n’a pas pu être préparé.'
            )
          }
        }
      },
      () => {
        if (pending.current === attempt) {
          pending.current = null
        }
      }
    )
  }

  return (
    <section
      aria-label={t('pegolotti.invoices.9c9936c9309d', 'Assisted review')}
      className="space-y-2 border-t border-border pt-3 text-sm"
    >
      <label htmlFor={selectionId} className="font-medium">
        {t('pegolotti.invoices.1f1a346a18c2', 'Pages to review with the Invoice Agent')}
      </label>
      <p id={`${selectionId}-hint`} className="text-xs text-muted-foreground">
        {t('pegolotti.invoices.09a4e8798028', 'Choose up to')}{' '}
        {PEGOLOTTI_ASSISTED_INVOICE_PAGE_LIMIT}{' '}
        {t('pegolotti.invoices.74f51ddea12e', 'pages between 1 and')} {request.pdf.numPages}
        {t(
          'pegolotti.invoices.94c00e3d5dd0',
          ', separated by commas. They will be attached to the draft before sending.'
        )}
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
          {phase === 'preparing'
            ? t('pegolotti.invoices.3cad8f9b7e3c', 'Preparing…')
            : t('pegolotti.invoices.d66434981ae9', 'Prepare draft')}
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
            {t('pegolotti.invoices.c4868b4f2b22', 'Cancel order preparation')}
          </Button>
        )}
      </div>
      {notice && (
        <p role="alert" className="text-xs text-destructive">
          {notice}
        </p>
      )}
      {phase === 'prepared' && (
        <p role="status">
          {t(
            'pegolotti.invoices.4a02ac16ef1a',
            "The draft is ready in the Invoice Agent's conversation."
          )}
        </p>
      )}
    </section>
  )
}
