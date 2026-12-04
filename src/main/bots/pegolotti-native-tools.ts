import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import { usesPegolottiNativeTools } from '../../shared/bots/pegolotti-native-tools'
import { distributionChannel } from '../../shared/distribution/distribution-policy'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readAgentSessionRecordStore } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'

export function pegolottiNativeBotSession(
  runtime: Pick<OrcaRuntimeService, 'bots'>,
  sessionId: string | null
): boolean {
  if (distributionChannel !== 'mac-app-store') {
    return false
  }
  const record = sessionId && readAgentSessionRecordStore()?.getRecord(sessionId)
  if (!record || record.location.workspaceKind !== 'folder') {
    return false
  }
  const bot = botOfHomeWorkspace(runtime.bots.list(), record.location.workspaceId)
  return usesPegolottiNativeTools(record, bot)
}
