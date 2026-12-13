import type { AgentLaunchModeReceipt } from '../../shared/agent-launch/contracts/agent-launch-intent'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readAgentSessionRecordStore } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { OrchestrationError } from '../runtime/orchestration/orchestration-error'
import { isPegolottiConnectorAuthoringFolder } from './connector-native-workspace'

/** The folder path of a folder workspace, for checks that read its owner marker. */
export function folderWorkspacePath(
  runtime: Pick<OrcaRuntimeService, 'listFolderWorkspaces'>,
  workspaceId: string | undefined
): string | undefined {
  return runtime
    .listFolderWorkspaces()
    .find((entry) => folderWorkspaceKey(entry.id) === workspaceId)?.folderPath
}

/** Only a structured Codex thread can have its shell withheld, so no other worker runs in the
 *  connector folder: a terminal agent or another provider would keep a shell beside the drafts. */
export async function refusePegolottiConnectorShellWorker(
  runtime: Pick<OrcaRuntimeService, 'listFolderWorkspaces'>,
  workspaceId: string | undefined,
  args: {
    agent: string | undefined
    chat: string | null
    mode: AgentLaunchModeReceipt
  }
): Promise<void> {
  const folderPath = folderWorkspacePath(runtime, workspaceId)
  if (!folderPath || !(await isPegolottiConnectorAuthoringFolder(folderPath))) {
    return
  }
  const shellCanBeWithheld = args.chat
    ? readAgentSessionRecordStore()?.getRecord(args.chat)?.provider === 'codex'
    : args.agent === 'codex' && args.mode.mode === 'structured'
  if (!shellCanBeWithheld) {
    throw new OrchestrationError(
      'invalid_argument',
      'Workers in the Pegolotti connector folder run only as structured Codex chats (--agent codex).'
    )
  }
}
