const nativeCodes = new Set([
  'program-broker-rejected',
  'program-deadline',
  'program-execution-failed',
  'program-execution-limit',
  'program-html-limit',
  'program-html-rejected',
  'program-json-limit',
  'program-operation-invalid',
  'program-operation-limit',
  'program-operation-unavailable',
  'program-output-invalid',
  'program-output-limit',
  'program-resolve-rejected',
  'program-resolve-unavailable',
  'program-redirect-rejected',
  'program-render-unavailable',
  'program-request-limit',
  'program-response-limit',
  'program-route-rejected',
  'program-write-rejected',
  'program-write-unavailable',
  'program-syntaxerror',
  'program-typeerror',
  'program-referenceerror',
  'program-rangeerror',
  'program-internalerror'
])

export function connectorProgramFailureDiagnostic(error: unknown): string | undefined {
  const code =
    error instanceof Error ? error.message.match(/\bprogram-[a-z0-9-]+\b/)?.[0] : undefined
  return code && nativeCodes.has(code) ? code : undefined
}
