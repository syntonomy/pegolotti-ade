import { useContext } from 'react'
import { PegolottiAssistantWorkspaceContext } from '@/components/pegolotti/pegolotti-assistant-presentation'
import { cn } from '@/lib/class-names'
import type { TabGroupLayoutNode } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { TabGroupSplitNodeTree } from './TabGroupSplitNodeTree'
import { WorkspaceTabDragLayer } from './WorkspaceTabDragLayer'
import { BotHomeChat } from '../bots/BotHomeChat'

/** Compose main-window chrome around the shared drag scope/tree; other hosts supply their own chrome. */
export default function TabGroupSplitLayout({
  layout,
  worktreeId,
  focusedGroupId,
  isWorktreeActive
}: {
  layout: TabGroupLayoutNode
  worktreeId: string
  focusedGroupId?: string
  isWorktreeActive: boolean
}): React.JSX.Element {
  const assistant = useContext(PegolottiAssistantWorkspaceContext) === worktreeId
  const shownLayout =
    assistant && focusedGroupId ? { type: 'leaf' as const, groupId: focusedGroupId } : layout
  return (
    <WorkspaceTabDragLayer worktreeId={worktreeId} enabled={isWorktreeActive && !assistant}>
      {({ isTabDragActive, hoveredTabInsertion, setDragRootNode }) => (
        /* Keep the 4px drag strip outside resize panes to align the 36px header; the wrapper owns the single sidebar seam. */
        <div
          ref={setDragRootNode}
          className={cn(
            'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden',
            !assistant && 'workspace-sidebar-seam border-l border-border'
          )}
        >
          {!assistant && (
            <div className="h-1 shrink-0 bg-tab-bar" data-terminal-focus-release-surface="true" />
          )}
          <div className="flex flex-1 min-w-0 min-h-0 overflow-hidden">
            <TabGroupSplitNodeTree
              layout={shownLayout}
              worktreeId={worktreeId}
              focusedGroupId={focusedGroupId}
              isWorktreeActive={isWorktreeActive}
              isTabDragActive={isTabDragActive}
              hoveredTabInsertion={hoveredTabInsertion}
              tabStrip={assistant ? 'external' : 'attached'}
            />
          </div>
          {isWorktreeActive ? <BotHomeChat workspaceId={worktreeId} /> : null}
        </div>
      )}
    </WorkspaceTabDragLayer>
  )
}
