import { useEffect, useMemo, useState } from 'react'
import { MapPin } from 'lucide-react'
import { toast } from 'sonner'
import { Card } from '@/components/ui/card'
import { openPegolottiConversation } from '@/lib/agent-session/open/open-pegolotti-conversation'
import { openBotChat } from '@/lib/bot-catalog'
import { readHostBots } from '@/lib/bot-catalog-snapshot'
import { botHostTarget } from '@/lib/bot-hosts'
import { useAppStore } from '@/store'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { RecordSelect } from '../PegolottiRecordSelect'
import { usePegolottiSupplierDirectory } from '../use-pegolotti-supplier-directory'
import { usePegolottiPortalPreview } from './usePegolottiPortalPreview'
import { usePegolottiWorldActors } from './usePegolottiWorldActors'
import { usePegolottiWorldBrowser } from './usePegolottiWorldBrowser'
import { PegolottiWorldStage } from './PegolottiWorldStage'
import { PegolottiWorldActorActivity } from './PegolottiWorldActorActivity'
import { worldStationForRole, type PegolottiWorldScope } from './world-role-stations'
import {
  openInvoiceBatch,
  openObservedWorldConversation,
  openProductReviewConversation,
  getWorldActorStateLabels
} from './world-role-activity'
import { useTranslate } from '@/i18n/use-translate'

export type { PegolottiWorldScope } from './world-role-stations'

type Actor = ReturnType<typeof usePegolottiWorldActors>[number]
type BotIdentity = { botId: string; hostId: Actor['hostId'] }
const overview = 'overview'

export default function PegolottiAgentWorld({
  focus,
  onOpenWorkspace,
  scope,
  conversation
}: {
  focus?: BotIdentity
  onOpenWorkspace?: () => void
  scope?: PegolottiWorldScope
  conversation?: BotIdentity & { sessionId?: string }
}): React.JSX.Element {
  const t = useTranslate()
  const worldActorStateLabels = getWorldActorStateLabels(t)
  const [section, setSection] = useState<HTMLElement | null>(null)
  const [visible, setVisible] = useState(false)
  const [started, setStarted] = useState(false)
  const focusKey = focus && JSON.stringify([focus.hostId, focus.botId])
  const [localSelection, setLocalSelection] = useState<{
    focusKey?: string
    actorId: string | null
  }>()
  const actors = usePegolottiWorldActors(started)
  const suppliers = usePegolottiSupplierDirectory(window.api?.pegolotti)
  const focusedActor =
    focus && actors.find((actor) => actor.botId === focus.botId && actor.hostId === focus.hostId)
  const selection =
    localSelection && localSelection.focusKey === focusKey
      ? localSelection.actorId
      : focusedActor?.id
  const scopeRole = scope?.role
  const scopeSupplierId = scope?.supplierId
  const participants = useMemo(
    () =>
      scopeRole || scopeSupplierId
        ? actors.filter(
            (entry) =>
              (!scopeRole || entry.station?.role === scopeRole) &&
              (!scopeSupplierId ||
                (entry.worksite?.supplierId ?? entry.homeSupplierId) === scopeSupplierId)
          )
        : [],
    [actors, scopeRole, scopeSupplierId]
  )
  const actor = scope
    ? (participants.find((entry) => entry.id === focusedActor?.id) ??
      participants.find(({ state }) => state === 'busy') ??
      participants[0])
    : actors.find((candidate) => candidate.id === selection)
  const stationSlot = scope?.role ? worldStationForRole(scope.role)?.slot : undefined
  const scopeSupplier = scope?.supplierId ?? actor?.worksite?.supplierId ?? actor?.homeSupplierId
  const contextual = scope !== undefined
  const context = useMemo(
    () =>
      contextual
        ? {
            stationSlot,
            supplierId: scopeSupplier,
            participants: new Set(participants.map(({ id }) => id))
          }
        : undefined,
    [contextual, participants, scopeSupplier, stationSlot]
  )
  const location =
    actor?.worksite?.supplierName ??
    suppliers.find(({ id }) => id === (scope?.supplierId ?? actor?.homeSupplierId))?.name
  const sessionHost = actor?.session?.hostId ?? actor?.hostId
  const cart = actor?.basketCartActivity
  const cartRunning = cart?.phase === 'running'
  const browser = usePegolottiWorldBrowser({
    enabled:
      visible &&
      !cartRunning &&
      sessionHost === LOCAL_EXECUTION_HOST_ID &&
      (!actor?.supplierWork?.length || (actor.state === 'busy' && Boolean(actor.session))),
    botId: actor?.botId,
    hostId: actor?.hostId,
    sessionId: actor?.state === 'busy' ? actor.session?.sessionId : undefined,
    sessionWorktreeId: actor?.state === 'busy' ? actor.session?.worktreeId : undefined,
    task: actor?.taskBrowser
  })
  const portalFrame = usePegolottiPortalPreview(
    visible && actor?.hostId === LOCAL_EXECUTION_HOST_ID ? actor.botId : undefined,
    cartRunning ? (cart.currentStep?.supplierId ?? null) : undefined
  )
  const frame = portalFrame?.canvas ?? (cartRunning ? null : browser.canvas)
  const homeOpen =
    contextual &&
    actor &&
    conversation &&
    actor.botId === conversation.botId &&
    actor.hostId === conversation.hostId
  const specificActivity = Boolean(
    actor?.invoiceBatchSupplierId ||
    actor?.productReview ||
    (actor?.session &&
      actor.state !== 'idle' &&
      actor.session.sessionId !== conversation?.sessionId)
  )
  const stationOnScreen =
    actor?.station &&
    ((scope?.role && actor.station.role === scope.role) ||
      (scope?.supplierId && actor.station.navigation.destination === 'suppliers'))

  useEffect(() => {
    if (!section) {
      return
    }
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry.isIntersecting)
      if (entry.isIntersecting) {
        setStarted(true)
      }
    })
    observer.observe(section)
    return () => observer.disconnect()
  }, [section])

  async function openHome(selected: Actor): Promise<void> {
    const current = () => {
      const state = useAppStore.getState()
      return state.activeOrcaProfileId === selected.profileId && !state.orcaProfileSwitching
    }
    if (!current()) {
      return
    }
    try {
      const bot = readHostBots(selected.hostId).find(({ id }) => id === selected.botId)
      if (bot) {
        await openPegolottiConversation({
          profileId: selected.profileId,
          sessionId: await openBotChat(bot),
          worktreeId: folderWorkspaceKey(bot.folderWorkspaceId),
          target: botHostTarget(bot.hostId),
          displayName: bot.name
        })
        return
      }
    } catch {
      // Keep the character selected so the user can retry.
    }
    if (current()) {
      toast.error(
        t('pegolotti.assistants.87a769167826', "This assistant's conversation could not be opened.")
      )
    }
  }

  function openActivity(selected: Actor): void {
    const state = useAppStore.getState()
    if (selected.profileId !== state.activeOrcaProfileId || state.orcaProfileSwitching) {
      return
    }
    if (selected.session) {
      openObservedWorldConversation(selected)
    } else if (selected.invoiceBatchSupplierId) {
      openInvoiceBatch(selected)
    } else if (selected.productReview) {
      openProductReviewConversation(selected)
    } else {
      void openHome(selected)
    }
  }

  function selectActor(id: string): void {
    if (contextual) {
      return
    }
    const actorId = id === overview ? null : id
    if (actorId && !actors.some((entry) => entry.id === actorId)) {
      return
    }
    setLocalSelection({ focusKey, actorId })
  }

  function openBrowser(): void {
    if (browser.openPage?.()) {
      onOpenWorkspace?.()
    } else {
      toast.error(
        t('pegolotti.assistants.d781634c2a7c', "This assistant's tab is no longer available.")
      )
    }
  }

  return (
    <section
      ref={setSection}
      aria-label={t('pegolotti.assistants.ab54ca13a961', '3D activity')}
      className="min-w-0 space-y-3"
    >
      <header className="flex flex-wrap items-end gap-x-4 gap-y-2">
        {!contextual && (
          <div className="min-w-36 flex-1">
            <RecordSelect
              label={t('pegolotti.assistants.bf400cf54ef0', 'Track in scene')}
              value={actor?.id ?? overview}
              onChange={selectActor}
              options={[
                [overview, 'Vue d’ensemble'],
                ...actors.map(({ id, name }) => [id, name] as const)
              ]}
            />
          </div>
        )}
        {contextual && actor && <p className="text-sm font-medium">{actor.name}</p>}
        {location && (
          <p className="flex min-h-9 items-center gap-1.5 text-sm text-muted-foreground">
            <MapPin aria-hidden="true" className="size-4 shrink-0" />
            {location}
          </p>
        )}
      </header>
      <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
        {started && (
          <PegolottiWorldStage
            actors={actors}
            suppliers={suppliers}
            selectedId={actor?.id ?? null}
            context={context}
            browserFrame={frame}
            portalSupplierName={portalFrame?.supplierName}
            basketCatalogue={portalFrame?.basketCatalogue}
            openPage={
              !cartRunning && !portalFrame && browser.openPage && onOpenWorkspace
                ? openBrowser
                : null
            }
            openActor={selectActor}
          />
        )}
      </Card>
      {contextual && started && !actor && (
        <p className="text-sm text-muted-foreground">
          {t('pegolotti.assistants.304762678073', 'No assistants in this workspace.')}
        </p>
      )}
      {actor && (
        <PegolottiWorldActorActivity
          actor={actor}
          stateLabel={worldActorStateLabels[actor.state]}
          hideStation={Boolean(stationOnScreen)}
          openActivity={!homeOpen || specificActivity ? () => openActivity(actor) : undefined}
          openHome={homeOpen ? undefined : () => void openHome(actor)}
        />
      )}
    </section>
  )
}
