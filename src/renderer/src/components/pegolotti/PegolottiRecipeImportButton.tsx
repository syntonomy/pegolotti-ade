import { FileUp } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { requestNativeChatComposerFocus } from '@/components/native-chat/composer/focus/native-chat-composer-focus-intent'
import { Button } from '@/components/ui/button'
import { openPegolottiConversation } from '@/lib/agent-session/open/open-pegolotti-conversation'
import { structuredAgentSessionTabId } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { PegolottiRecipeArchiveApi } from '../../../../shared/pegolotti-recipe-archive'

export function PegolottiRecipeImportButton({
  api,
  profileId,
  onOpenChat
}: {
  api: PegolottiRecipeArchiveApi
  profileId: string
  onOpenChat?: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const pending = useRef<AbortController | null>(null)
  const errorId = useId()
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => () => pending.current?.abort(), [profileId])

  async function prepare(file: File) {
    if (pending.current) {
      return
    }
    const attempt = new AbortController()
    pending.current = attempt
    setWorking(true)
    setError(null)
    try {
      const { preparePegolottiRecipeImportDraft } = await import('./pegolotti-recipe-import-draft')
      const destination = await preparePegolottiRecipeImportDraft({
        api,
        profileId,
        file,
        signal: attempt.signal
      })
      attempt.signal.throwIfAborted()
      await openPegolottiConversation({
        ...destination,
        profileId,
        displayName: 'Agent Recettes',
        target: { kind: 'local' },
        onOpened: () => {
          if (!attempt.signal.aborted) {
            onOpenChat?.()
            requestNativeChatComposerFocus(structuredAgentSessionTabId(destination.sessionId), {
              revealDraft: true
            })
          }
        }
      })
    } catch (reason) {
      if (!attempt.signal.aborted) {
        setError(reason instanceof Error ? reason.message : 'Le document n’a pas pu être joint.')
      }
    } finally {
      if (pending.current === attempt) {
        pending.current = null
        if (!attempt.signal.aborted) {
          setWorking(false)
        }
      }
    }
  }

  if (!api.stageImport) {
    return null
  }
  return (
    <div className="space-y-1">
      <input
        ref={input}
        type="file"
        accept=".pdf,.png,application/pdf,image/png"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) {
            void prepare(file)
          }
        }}
      />
      <Button
        variant="outline"
        disabled={working}
        aria-describedby={error ? errorId : undefined}
        onClick={() => input.current?.click()}
      >
        <FileUp aria-hidden="true" />
        {working ? 'Préparation…' : 'Importer une fiche PDF ou PNG'}
      </Button>
      {error && (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
