import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { AGENT_CURSOR_GLYPH_PATH } from '@/components/browser-pane/agent-cursor/agent-cursor-glyph'
import {
  readActiveBrowserAgentPageId,
  readBrowserAgentCursor,
  subscribeToBrowserAgentActivity
} from '@/components/browser-pane/agent-cursor/browser-agent-activity-state'
import { webviewRegistry } from '@/components/browser-pane/host-guest/webview-registry'
import { useBots } from '@/lib/bot-catalog'
import { useBotOwnChats } from '@/lib/bot-own-chats'
import { activateBrowserPagePaletteResult } from '@/lib/browser/palette/browser-page-palette-activation'
import { useAppStore } from '@/store'
import { structuredSessionIdFromNotificationPane } from '../../../../../shared/agent-session/view/structured-session-notification-pane'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { PegolottiWorldTaskBrowser } from './world-orchestrated-work'
import { findWorldBrowserPage, visibleWorldBrowserUrl } from './world-browser-page'

const FRAME_INTERVAL_MS = 250
const MAX_FRAME_DIMENSION = 960
export function usePegolottiWorldBrowser({
  enabled,
  botId,
  hostId,
  sessionId,
  sessionWorktreeId,
  task
}: {
  enabled: boolean
  botId?: string | null
  hostId?: ExecutionHostId | null
  sessionId?: string
  sessionWorktreeId?: string
  task?: PegolottiWorldTaskBrowser | null
}): { canvas: HTMLCanvasElement | null; openPage: (() => boolean) | null } {
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const taskIsCurrent = Boolean(profileId && task?.profileId === profileId)
  const canObserve =
    enabled && hostId === LOCAL_EXECUTION_HOST_ID && (taskIsCurrent || Boolean(botId))
  const bots = useBots(canObserve && !task)
  const bot = bots.find((entry) => entry.id === botId && entry.hostId === hostId)
  const sideChats = useBotOwnChats(bot ?? null)
  const homeSessionId = bot?.chatSessionId
  const claimedSession = task ? (taskIsCurrent ? task.sessionId : undefined) : sessionId
  const sessionIds = useMemo(
    () =>
      claimedSession
        ? [claimedSession]
        : [
            homeSessionId,
            ...(sideChats ?? []).map(({ paneKey }) =>
              structuredSessionIdFromNotificationPane(paneKey)
            )
          ].filter((id): id is string => Boolean(id)),
    [homeSessionId, claimedSession, sideChats]
  )
  const readPageId = (): string | null => readActiveBrowserAgentPageId(sessionIds)
  const pageId = useSyncExternalStore(subscribeToBrowserAgentActivity, readPageId, readPageId)
  const worktreeId = task
    ? taskIsCurrent
      ? task.worktreeId
      : undefined
    : bot
      ? (sessionWorktreeId ?? folderWorkspaceKey(bot.folderWorkspaceId))
      : undefined
  const page = useAppStore((state) =>
    pageId ? findWorldBrowserPage(state.browserPagesByWorkspace, pageId, worktreeId) : null
  )
  const sourceKey =
    canObserve && profileId && page
      ? JSON.stringify([
          profileId,
          botId,
          task?.runId,
          task?.taskId,
          task?.dispatchId,
          worktreeId,
          sessionIds,
          page.id
        ])
      : null
  const [shown, setShown] = useState<{ key: string; canvas: HTMLCanvasElement } | null>(null)

  useLayoutEffect(() => {
    if (!sourceKey || !pageId) {
      return
    }
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context) {
      return
    }
    let stopped = false
    let takingFrame = false
    let generation = 0
    let pending: number | undefined
    let webview: Electron.WebviewTag | undefined
    const cursorPath = new Path2D(AGENT_CURSOR_GLYPH_PATH)
    const navigationEvents = [
      'did-start-navigation',
      'did-start-loading',
      'destroyed',
      'render-process-gone'
    ]
    const stillOwned = (): boolean => {
      const state = useAppStore.getState()
      return (
        findWorldBrowserPage(state.browserPagesByWorkspace, pageId, worktreeId) !== null &&
        !state.orcaProfileSwitching &&
        state.activeOrcaProfileId === profileId &&
        readActiveBrowserAgentPageId(sessionIds) === pageId
      )
    }
    const clear = (): void => {
      generation += 1
      if (canvas.width || canvas.height) {
        canvas.width = 0
        canvas.height = 0
        canvas.dispatchEvent(new Event('change'))
      }
      setShown((current) => (current?.canvas === canvas ? null : current))
    }
    const bind = (next: Electron.WebviewTag | undefined): void => {
      if (webview === next) {
        return
      }
      for (const event of navigationEvents) {
        webview?.removeEventListener(event, clear)
        next?.addEventListener(event, clear)
      }
      webview = next
      clear()
    }
    const takeFrame = async (): Promise<void> => {
      bind(webviewRegistry.get(pageId))
      const view = webview
      const url =
        view?.isConnected && !view.isLoadingMainFrame() ? visibleWorldBrowserUrl(view) : null
      if (!view || !url) {
        clear()
        return
      }
      const frameGeneration = generation
      const frame = await view.capturePage()
      if (frame.isEmpty() || stopped || !stillOwned() || frameGeneration !== generation) {
        return
      }
      const { width, height } = frame.getSize()
      const longestSide = Math.max(width, height)
      const thumbnail =
        longestSide > MAX_FRAME_DIMENSION
          ? frame.resize(
              width >= height ? { width: MAX_FRAME_DIMENSION } : { height: MAX_FRAME_DIMENSION }
            )
          : frame
      const image = new Image()
      image.src = thumbnail.toDataURL()
      await image.decode()
      if (
        stopped ||
        !stillOwned() ||
        frameGeneration !== generation ||
        webviewRegistry.get(pageId) !== view ||
        visibleWorldBrowserUrl(view) !== url
      ) {
        return
      }
      if (canvas.width !== image.naturalWidth || canvas.height !== image.naturalHeight) {
        canvas.width = image.naturalWidth
        canvas.height = image.naturalHeight
      }
      context.drawImage(image, 0, 0)
      const cursor = readBrowserAgentCursor(pageId)
      if (cursor && cursor.viewportWidth > 0 && cursor.viewportHeight > 0) {
        const palette = getComputedStyle(document.documentElement)
        context.save()
        context.translate(
          (cursor.x / cursor.viewportWidth) * canvas.width - 3,
          (cursor.y / cursor.viewportHeight) * canvas.height - 2.6
        )
        context.lineWidth = 2.5
        context.lineJoin = 'round'
        context.strokeStyle = palette.getPropertyValue('--background').trim()
        context.fillStyle = palette.getPropertyValue('--foreground').trim()
        context.stroke(cursorPath)
        // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- Canvas fills a Path2D.
        context.fill(cursorPath)
        context.restore()
      }
      canvas.dispatchEvent(new Event('change'))
      setShown((current) => (current?.canvas === canvas ? current : { key: sourceKey, canvas }))
    }
    const schedule = (): void => {
      if (
        !stopped &&
        !takingFrame &&
        pending === undefined &&
        stillOwned() &&
        document.visibilityState === 'visible'
      ) {
        pending = window.setTimeout(capture, FRAME_INTERVAL_MS)
      }
    }
    const capture = (): void => {
      pending = undefined
      if (!stopped && stillOwned() && document.visibilityState === 'visible') {
        takingFrame = true
        void takeFrame()
          .catch(clear)
          .finally(() => {
            takingFrame = false
            schedule()
          })
      }
    }
    const suspend = (): void => {
      window.clearTimeout(pending)
      pending = undefined
      clear()
    }
    const checkOwnership = (): void => {
      if (stillOwned()) {
        schedule()
      } else {
        suspend()
      }
    }
    const visibilityChanged = (): void => {
      if (document.visibilityState === 'visible') {
        schedule()
      } else {
        suspend()
      }
    }
    const unsubscribeActivity = subscribeToBrowserAgentActivity(checkOwnership)
    const unsubscribeStore = useAppStore.subscribe(checkOwnership)
    document.addEventListener('visibilitychange', visibilityChanged)
    schedule()
    return () => {
      stopped = true
      unsubscribeActivity()
      unsubscribeStore()
      document.removeEventListener('visibilitychange', visibilityChanged)
      bind(undefined)
      suspend()
    }
  }, [pageId, profileId, sessionIds, sourceKey, worktreeId])

  const canvas = shown && shown.key === sourceKey ? shown.canvas : null
  return {
    canvas,
    openPage:
      canvas && page
        ? () => {
            const state = useAppStore.getState()
            const view = webviewRegistry.get(page.id)
            const current = findWorldBrowserPage(state.browserPagesByWorkspace, page.id, worktreeId)
            if (
              state.orcaProfileSwitching ||
              readActiveBrowserAgentPageId(sessionIds) !== page.id ||
              state.activeOrcaProfileId !== profileId ||
              !current ||
              !view?.isConnected ||
              view.isLoadingMainFrame() ||
              !visibleWorldBrowserUrl(view)
            ) {
              return false
            }
            const result = activateBrowserPagePaletteResult({
              pageId: current.id,
              workspaceId: current.workspaceId,
              worktreeId: current.worktreeId,
              executionHostId: LOCAL_EXECUTION_HOST_ID
            })
            return result.status === 'activated'
          }
        : null
  }
}
