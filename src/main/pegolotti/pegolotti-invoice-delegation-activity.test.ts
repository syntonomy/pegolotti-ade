import { expect, it } from 'vitest'
import { createOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import { PEGOLOTTI_INVOICES_TEMPLATE } from '../../shared/bots/bot-template-catalog/pegolotti'
import { makeTestBot } from '../bots/bot.test-fixture'
import { projectInvoiceDelegationActivity } from './pegolotti-invoice-delegation-activity'

const mainSession = createOrcaSessionId(() => 'e68ac866-a5c1-47fa-86b0-b34ed7d43f8d')
const invoiceSession = createOrcaSessionId(() => '25d15038-a4f7-4cde-9816-a313b4dc4e7c')

function activityFixture() {
  return {
    profileId: 'restaurant',
    assignment: {
      profileId: 'restaurant',
      supplierId: 'metro',
      accountKey: 'verified-invoice-account',
      runId: 'run-native',
      taskId: 'task-invoices',
      dispatchId: 'dispatch-exact',
      marker: 'Pegolotti Factures · preuve conservée',
      operationId: 'native-delivery-operation',
      senderBotId: 'bot-principal',
      senderSessionId: mainSession,
      coordinatorSessionId: mainSession,
      recipientBotId: 'bot-factures',
      recipientRootSessionId: invoiceSession,
      recipientSessionId: invoiceSession,
      recipientWorktreeId: 'folder:invoices'
    },
    supplier: { id: 'metro', accountKey: 'verified-invoice-account' },
    bots: [
      makeTestBot({
        id: 'bot-principal',
        folderWorkspaceId: 'principal',
        pegolottiManagedRole: 'main-assistant'
      }),
      makeTestBot({
        id: 'bot-factures',
        folderWorkspaceId: 'invoices',
        pegolottiManagedRole: 'invoices',
        templateId: PEGOLOTTI_INVOICES_TEMPLATE
      })
    ],
    sender: {
      sessionId: mainSession,
      provider: 'codex',
      location: {
        executionHostId: 'local',
        workspaceId: 'folder:principal',
        workspaceKind: 'folder',
        wslDistro: null
      }
    },
    recipient: {
      sessionId: invoiceSession,
      provider: 'codex',
      location: {
        executionHostId: 'local',
        workspaceId: 'folder:invoices',
        workspaceKind: 'folder',
        wslDistro: null
      }
    },
    task: {
      id: 'task-invoices',
      run_id: 'run-native',
      spec: 'Pegolotti Factures · preuve conservée\nConsulter les factures du fournisseur.',
      status: 'dispatched'
    },
    currentDispatch: {
      id: 'dispatch-exact',
      run_id: 'run-native',
      task_id: 'task-invoices',
      status: 'pending',
      creator_orca_session_id: mainSession,
      assignee_orca_session_id: invoiceSession,
      creator_pane_key: null,
      assignee_pane_key: null,
      host_scope: null
    },
    operationId: 'native-delivery-operation'
  } satisfies Parameters<typeof projectInvoiceDelegationActivity>[0]
}

it('shows the exact assignment while its message is unconfirmed and follows its native state', () => {
  const evidence = activityFixture()
  expect(projectInvoiceDelegationActivity(evidence)).toMatchObject({
    profileId: 'restaurant',
    supplierId: 'metro',
    recipientBotId: 'bot-factures',
    dispatchId: 'dispatch-exact',
    taskStatus: 'dispatched',
    dispatchStatus: 'pending',
    link: null
  })
  expect(
    projectInvoiceDelegationActivity({
      ...evidence,
      task: { ...evidence.task, status: 'completed' },
      currentDispatch: { ...evidence.currentDispatch, status: 'completed' }
    })
  ).toMatchObject({
    dispatchId: 'dispatch-exact',
    taskStatus: 'completed',
    dispatchStatus: 'completed'
  })
})

it('withholds the activity when the account, role, profile or native attempt no longer match', () => {
  const evidence = activityFixture()
  expect(projectInvoiceDelegationActivity({ ...evidence, assignment: null })).toBeNull()
  expect(
    projectInvoiceDelegationActivity({ ...evidence, profileId: 'another-restaurant' })
  ).toBeNull()
  expect(
    projectInvoiceDelegationActivity({
      ...evidence,
      supplier: { id: 'metro', accountKey: 'replacement-account' }
    })
  ).toBeNull()
  expect(
    projectInvoiceDelegationActivity({
      ...evidence,
      bots: evidence.bots.map((bot) =>
        bot.id === 'bot-factures' ? { ...bot, pegolottiManagedRole: 'orders' } : bot
      )
    })
  ).toBeNull()
  expect(
    projectInvoiceDelegationActivity({
      ...evidence,
      currentDispatch: { ...evidence.currentDispatch, id: 'later-attempt', status: 'completed' }
    })
  ).toBeNull()
})
