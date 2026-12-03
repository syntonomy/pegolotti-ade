import { posix, win32 } from 'node:path'

export function claudeGlobalConfigFileCandidates(args: {
  env: { CLAUDE_CONFIG_DIR?: string; CLAUDE_CODE_CUSTOM_OAUTH_URL?: string }
  homeDir: string
  style: 'posix' | 'win32'
}): [string, string] {
  const { join } = args.style === 'win32' ? win32 : posix
  const legacyDir = (args.env.CLAUDE_CONFIG_DIR ?? join(args.homeDir, '.claude')).normalize('NFC')
  const legacyFile = join(legacyDir, '.config.json')
  const suffix = args.env.CLAUDE_CODE_CUSTOM_OAUTH_URL ? '-custom-oauth' : ''
  return [legacyFile, join(args.env.CLAUDE_CONFIG_DIR || args.homeDir, `.claude${suffix}.json`)]
}

/** Claude prefers legacy .config.json, then .claude.json under CLAUDE_CONFIG_DIR or home. */
export function resolveClaudeGlobalConfigFile(
  args: Parameters<typeof claudeGlobalConfigFileCandidates>[0] & {
    exists: (filePath: string) => boolean
  }
): string {
  const [legacyFile, currentFile] = claudeGlobalConfigFileCandidates(args)
  return args.exists(legacyFile) ? legacyFile : currentFile
}
