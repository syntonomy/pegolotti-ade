export function isAgentSessionAiSharingFailureKind(
  kind: unknown
): kind is 'aiSharingConsentRequired' | 'aiSharingDestinationUnresolved' | 'aiSharingRevoked' {
  return (
    kind === 'aiSharingConsentRequired' ||
    kind === 'aiSharingDestinationUnresolved' ||
    kind === 'aiSharingRevoked'
  )
}
