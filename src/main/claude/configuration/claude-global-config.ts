import { access, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { claudeGlobalConfigFileCandidates } from './claude-global-config-paths'
import { isRecord } from '../../../shared/agent-status/child-work/agent-status-child-work-value-guards'

/** The global config a local Claude child launched with this env reads; null when missing or unreadable. */
export async function readClaudeGlobalConfig(
  env: Record<string, string>,
  platform: NodeJS.Platform = process.platform
): Promise<Record<string, unknown> | null> {
  const style = platform === 'win32' ? 'win32' : 'posix'
  const [legacyFile, currentFile] = claudeGlobalConfigFileCandidates({
    env,
    homeDir: (style === 'win32' ? env.USERPROFILE : env.HOME) || homedir(),
    style
  })
  const legacyExists = await access(legacyFile).then(
    () => true,
    () => false
  )
  const configFile = legacyExists ? legacyFile : currentFile
  try {
    const parsed: unknown = JSON.parse(await readFile(configFile, 'utf8'))
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}
