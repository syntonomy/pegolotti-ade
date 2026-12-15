import { expect, it } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import type { AgentSessionStatusSummary } from '../../../../../shared/agent-session/agent-session-wire'
import type { Worktree } from '../../../../../shared/worktree/types'
import { projectWorldSessionActivity } from './world-session-activity'
import { worldActorWorkspaces } from './world-actor-workspaces'

it('shows an active portal consultation even when another conversation waits for an answer', () => {
  const bot = { id: 'products', hostId: 'local', folderWorkspaceId: 'products' } as const
  const summaries: AgentSessionStatusSummary[] = [
    {
      sessionId: 'portal',
      workspaceId: 'folder:products',
      agent: 'codex',
      latestPrompt: '',
      updatedAt: 10,
      status: 'working',
      toolName: 'pegolotti_ade/consulter_portail_connector_0123456789abcdef'
    },
    {
      sessionId: 'review',
      workspaceId: 'folder:products',
      agent: 'codex',
      latestPrompt: '',
      updatedAt: 20,
      status: 'attention'
    }
  ]
  const activity = projectWorldSessionActivity(
    worldActorWorkspaces([bot], new Map()),
    new Map([
      [
        'local',
        {
          getSnapshot: () => new Map(summaries.map((summary) => [summary.sessionId, summary])),
          getSessionObservation: () => 'live'
        }
      ]
    ])
  )

  expect(activity.get(botRefKey(bot))).toMatchObject({
    portalSupplierId: 'connector-0123456789abcdef',
    session: { sessionId: 'portal' }
  })
})

it('picks the active worker over the home chat and ignores a workspace copy on another host', () => {
  const local = { id: 'agent-factures', hostId: 'local', folderWorkspaceId: 'factures' } as const
  const remote = { ...local, hostId: 'runtime:other' } as const
  const worker: Worktree = {
    id: 'suppliers::/worker-factures',
    hostId: 'local',
    repoId: 'suppliers',
    path: '/worker-factures',
    head: '',
    branch: 'agent-factures',
    isBare: false,
    isMainWorktree: false,
    displayName: 'Factures METRO',
    comment: '',
    linkedIssue: null,
    linkedPR: null,
    linkedLinearIssue: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 0
  }
  const summaries = (
    rows: readonly Pick<
      AgentSessionStatusSummary,
      'sessionId' | 'workspaceId' | 'status' | 'updatedAt'
    >[]
  ) => ({
    getSnapshot: () =>
      new Map(
        rows.map((row) => [row.sessionId, { agent: 'codex' as const, latestPrompt: '', ...row }])
      ),
    getSessionObservation: () => 'live' as const
  })

  const owners = worldActorWorkspaces(
    [local, remote],
    new Map([['local|folder:factures', [worker]]])
  )
  const activity = projectWorldSessionActivity(
    owners,
    new Map([
      [
        'local',
        summaries([
          {
            sessionId: 'home-factures',
            workspaceId: 'folder:factures',
            status: 'working',
            updatedAt: 25
          },
          { sessionId: 'worker-metro', workspaceId: worker.id, status: 'attention', updatedAt: 10 }
        ])
      ],
      [
        'runtime:other',
        summaries([
          {
            sessionId: 'remote-home',
            workspaceId: 'folder:factures',
            status: 'working',
            updatedAt: 20
          },
          { sessionId: 'unowned-copy', workspaceId: worker.id, status: 'attention', updatedAt: 50 }
        ])
      ]
    ])
  )

  expect(activity.get(botRefKey(local))?.session).toEqual({
    sessionId: 'worker-metro',
    worktreeId: 'suppliers::/worker-factures',
    hostId: 'local'
  })
  expect(activity.get(botRefKey(remote))?.session).toEqual({
    sessionId: 'remote-home',
    worktreeId: 'folder:factures',
    hostId: 'runtime:other'
  })
})

it('waits on a usage limit only while its work resumes by itself', () => {
  const bot = { id: 'factures', hostId: 'local', folderWorkspaceId: 'factures' } as const
  const failed = (sessionId: string, extra: Partial<AgentSessionStatusSummary>) =>
    projectWorldSessionActivity(
      worldActorWorkspaces([bot], new Map()),
      new Map([
        [
          'local',
          {
            getSnapshot: () =>
              new Map([
                [
                  sessionId,
                  {
                    sessionId,
                    workspaceId: 'folder:factures',
                    agent: 'codex' as const,
                    latestPrompt: '',
                    updatedAt: 10,
                    status: 'idle' as const,
                    turnOutcome: 'failure' as const,
                    ...extra
                  }
                ]
              ]),
            getSessionObservation: () => 'live' as const
          }
        ]
      ])
    ).get(botRefKey(bot))

  const cut = { turnItemId: 'turn', resetsAt: 1_000, continueAt: 2_000 }
  expect(
    failed('limited', { usageLimited: true, usageLimitContinue: { ...cut, state: 'scheduled' } })
  ).toMatchObject({ state: 'waiting', usageLimit: { resumes: true, at: 2_000 } })
  expect(failed('retried', { usageLimited: true, usageLimitRetry: 'retrying' })).toMatchObject({
    state: 'waiting'
  })
  expect(
    failed('given-up', { usageLimited: true, usageLimitContinue: { ...cut, state: 'failed' } })
  ).toMatchObject({ state: 'error', usageLimit: { resumes: false, abandoned: true } })
  expect(
    failed('off', { usageLimited: true, usageLimitContinue: { ...cut, state: 'off' } })
  ).toMatchObject({ state: 'error', usageLimit: { resumes: false, abandoned: false } })
  expect(failed('spent', { usageLimited: true, usageLimitRetry: 'abandoned' })).toMatchObject({
    state: 'error',
    usageLimit: { resumes: false, abandoned: true }
  })
  expect(failed('broken', {})).toMatchObject({ state: 'error' })
})
