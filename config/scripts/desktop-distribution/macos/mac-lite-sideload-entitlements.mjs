import { isDeepStrictEqual } from 'node:util'

const STORE_IDENTITY_CLAIMS = new Set([
  'com.apple.application-identifier',
  'application-identifier',
  'com.apple.developer.team-identifier'
])

export function deriveMacLiteSideloadEntitlements(source, { team, appId, inherited }) {
  if (
    source['com.apple.security.app-sandbox'] !== true ||
    (source['com.apple.security.inherit'] === true) !== inherited ||
    Object.keys(source).some((key) =>
      /get-task-allow|temporary-exception|automation\.apple-events/.test(key)
    )
  ) {
    throw new Error('Only production sandbox entitlements can be derived for Lite')
  }
  const output = {}
  for (const [key, value] of Object.entries(source)) {
    if (STORE_IDENTITY_CLAIMS.has(key)) {
      const expected = key === 'com.apple.developer.team-identifier' ? team : `${team}.${appId}`
      if (value !== expected) {
        throw new Error('The original Store identity differs from the signing team')
      }
      continue
    }
    if (!key.startsWith('com.apple.security.')) {
      throw new Error('Lite requires a Developer ID profile for this restricted entitlement')
    }
    output[key] = value
  }
  if (
    !inherited &&
    !isDeepStrictEqual(output['com.apple.security.application-groups'], [`${team}.${appId}`])
  ) {
    throw new Error('The Store sandbox application group changed')
  }
  return output
}
