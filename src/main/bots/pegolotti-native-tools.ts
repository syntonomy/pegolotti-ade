import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import { usesPegolottiNativeTools } from '../../shared/bots/pegolotti-native-tools'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readAgentSessionRecordStore } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'

export function pegolottiNativeBotSession(
  runtime: Pick<OrcaRuntimeService, 'bots'>,
  sessionId: string | null
): boolean {
  const record = sessionId && readAgentSessionRecordStore()?.getRecord(sessionId)
  if (!record) {
    return false
  }
  const bot = botOfHomeWorkspace(runtime.bots.list(), record.location.workspaceId)
  return usesPegolottiNativeTools(record, bot)
}
