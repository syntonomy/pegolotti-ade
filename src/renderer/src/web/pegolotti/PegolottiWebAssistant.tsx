import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowUp } from 'lucide-react'
import ReactMarkdown, { type Components } from 'react-markdown'
import { z } from 'zod'
import { NativeChatUserBubble } from '@/components/native-chat/messages/rows/NativeChatUserBubble'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Textarea } from '@/components/ui/textarea'
import {
  structuredAgentSessionMessageSendMutation,
  structuredAgentSessionSendBody
} from '../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { createStructuredAgentSessionOperationId } from '../../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { projectStructuredAgentSessionMessages } from '../../../../shared/agent-session/view/structured-agent-session-message-projection'
import { deriveNativeChatRowContent } from '../../../../shared/native-chat/transcript/row-content/native-chat-row-content'
import { commentMarkdownParsePlugins } from '../../../../shared/comment-markdown-parse-plugins'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import type { WebRuntimeClient } from '../runtime/client/web-runtime-client'
import { callPegolottiWeb } from './pegolotti-web-rpc'
import { usePegolottiWebAssistant } from './use-pegolotti-web-assistant'
import { useTranslate } from '@/i18n/use-translate'

const sendResult = z.object({ ok: z.boolean() })
const markdownComponents: Components = {
  img: () => null,
  a: ({ children, href }) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  )
}

export default function PegolottiWebAssistant({
  client,
  channel
}: {
  client: WebRuntimeClient
  channel?: { sessionId: string; name: string }
}): React.JSX.Element {
  const t = useTranslate()
  const { state, sessionId, current, error, retry } = usePegolottiWebAssistant(
    client,
    channel?.sessionId
  )
  const [ownedDraft, setDraft] = useState({ client, text: '' })
  const draft = ownedDraft.client === client ? ownedDraft.text : ''
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const inFlight = useRef<AbortController | null>(null)
  const lastAttempt = useRef<{
    client: WebRuntimeClient
    sessionId: string
    text: string
    operationId: string
  } | null>(null)
  const viewport = useRef<HTMLDivElement | null>(null)
  const atEnd = useRef(true)
  const messages = projectStructuredAgentSessionMessages(state.items, [], state.submissions)
  const working = state.working === true
  const canSend = Boolean(
    !channel && current && sessionId && state.fence !== null && !sending && !working
  )

  useEffect(() => {
    setSending(false)
    setSendError(null)
    return () => {
      inFlight.current?.abort()
      inFlight.current = null
      lastAttempt.current = null
    }
  }, [client])
  useEffect(() => {
    const element = viewport.current
    if (element && atEnd.current) {
      element.scrollTop = element.scrollHeight
    }
  }, [state.items])

  async function send(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const text = draft.trim()
    if (!canSend || !sessionId || state.fence === null || !text || inFlight.current) {
      return
    }
    const controller = new AbortController()
    inFlight.current = controller
    setSending(true)
    setSendError(null)
    const previous = lastAttempt.current
    const attempt =
      previous?.client === client && previous.sessionId === sessionId && previous.text === text
        ? previous
        : {
            client,
            sessionId,
            text,
            operationId: createStructuredAgentSessionOperationId(createNonSecureContextUuid)
          }
    const expectedRuntimeFence = state.fence
    lastAttempt.current = attempt
    await finishPegolottiAction(
      async () => {
        try {
          const params = structuredAgentSessionMessageSendMutation({
            sessionId,
            clientOperationId: attempt.operationId,
            expectedRuntimeFence,
            body: structuredAgentSessionSendBody(text, [])
          })
          const result = sendResult.parse(
            await callPegolottiWeb(client, 'agentSession.send', params, controller.signal)
          )
          if (!controller.signal.aborted) {
            lastAttempt.current = null
            if (result.ok) {
              setDraft((value) =>
                value.client === client && value.text.trim() === text ? { client, text: '' } : value
              )
              atEnd.current = true
              if (viewport.current) {
                viewport.current.scrollTop = viewport.current.scrollHeight
              }
            } else {
              setSendError('L’Assistant a refusé l’envoi. Vérifiez son état sur le bureau.')
            }
          }
        } catch {
          if (!controller.signal.aborted) {
            setSendError(
              'L’envoi n’a pas pu être confirmé. Vérifiez la conversation avant de réessayer.'
            )
          }
        }
      },
      () => {
        if (!controller.signal.aborted) {
          inFlight.current = null
          setSending(false)
        }
      }
    )
  }

  return (
    <section
      className="mx-auto flex h-full w-full max-w-3xl min-h-0 flex-col"
      aria-label={channel?.name ?? t('pegolotti.assistants.2be892bc6612', 'Pegolotti assistant')}
    >
      <div
        ref={viewport}
        className="scrollbar-sleek min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6"
        onScroll={(event) => {
          const element = event.currentTarget
          atEnd.current = element.scrollHeight - element.scrollTop - element.clientHeight < 40
        }}
      >
        {error ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
            {channel
              ? t(
                  'pegolotti.assistants.e2f7a5679118',
                  'The conversation is unavailable. Check that it is accessible on the desktop.'
                )
              : t(
                  'pegolotti.assistants.629d000eebb9',
                  'The Assistant is unavailable. Check that it is open on the computer.'
                )}
            <Button variant="outline" onClick={retry} className="min-h-11">
              {t('pegolotti.assistants.47d58e490eef', 'Retry')}
            </Button>
          </div>
        ) : !current ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoadingSpinner /> {t('pegolotti.assistants.0573da62b75b', 'Opening conversation…')}
          </p>
        ) : messages.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {channel
              ? t('pegolotti.assistants.4bcd8df94512', 'No messages in this conversation.')
              : t('pegolotti.assistants.ca4cc81dea83', 'Write to the Pegolotti Assistant.')}
          </p>
        ) : null}
        {messages.map((message) => {
          if (message.role !== 'user' && message.role !== 'assistant') {
            return null
          }
          const content = deriveNativeChatRowContent(message.blocks).markdown
          if (!content) {
            return null
          }
          return message.role === 'user' ? (
            <div key={message.id} className="flex justify-end">
              <NativeChatUserBubble className="whitespace-pre-wrap wrap-anywhere">
                {content}
              </NativeChatUserBubble>
            </div>
          ) : (
            <div
              key={message.id}
              className="min-w-0 space-y-2 wrap-anywhere text-sm leading-relaxed [&_a]:underline [&_code]:font-mono [&_ol]:list-decimal [&_ol]:ps-5 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_table]:block [&_table]:overflow-x-auto [&_ul]:list-disc [&_ul]:ps-5"
            >
              <ReactMarkdown
                skipHtml
                components={markdownComponents}
                remarkPlugins={commentMarkdownParsePlugins}
              >
                {content}
              </ReactMarkdown>
            </div>
          )
        })}
        {working && (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoadingSpinner />{' '}
            {channel
              ? t('pegolotti.assistants.5893407c46ba', 'The agent is replying…')
              : t('pegolotti.assistants.f5f5e73c15f2', 'The Assistant is replying…')}
          </p>
        )}
        {Boolean(state.actionablePromptIds?.length) && (
          <p role="status" className="text-sm text-muted-foreground">
            {t('pegolotti.assistants.4c93befe9bee', 'A response is awaited on the desktop.')}
          </p>
        )}
      </div>
      {channel ? (
        <p className="shrink-0 border-t border-border px-4 py-3 text-xs text-muted-foreground">
          {t(
            'pegolotti.assistants.de164f834469',
            'Read-only conversation. To reply to this agent, open its chat on the desktop.'
          )}
        </p>
      ) : (
        <form
          className="shrink-0 border-t bg-background p-4"
          onSubmit={(event) => void send(event)}
        >
          {sendError ? (
            <p role="alert" className="mb-2 text-sm text-destructive">
              {sendError}
            </p>
          ) : null}
          <div className="flex items-end gap-2">
            <Textarea
              value={draft}
              onChange={(event) => setDraft({ client, text: event.target.value })}
              rows={2}
              maxLength={8000}
              autoComplete="off"
              aria-label={t(
                'pegolotti.assistants.201a9c1ecf6d',
                'Message to the Pegolotti Assistant'
              )}
              placeholder={t('pegolotti.assistants.8f25b1936611', 'Your message')}
              className="min-h-11 resize-none text-base"
            />
            <Button
              type="submit"
              size="icon"
              className="min-h-11 min-w-11"
              disabled={!canSend || !draft.trim()}
              aria-label={t('pegolotti.assistants.0b5d2d7d2f8f', 'Send')}
            >
              {sending ? <LoadingSpinner /> : <ArrowUp aria-hidden="true" />}
            </Button>
          </div>
        </form>
      )}
    </section>
  )
}
