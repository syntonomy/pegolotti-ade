#!/usr/bin/env node

import {
  findMacReleaseSigningIdentity,
  readMacReleaseCredentials
} from './macos-release-credentials.cjs'

try {
  const { teamId } = readMacReleaseCredentials()
  if (process.env.CSC_LINK?.trim()) {
    if (!process.env.CSC_KEY_PASSWORD?.trim()) {
      throw new Error('CSC_KEY_PASSWORD is required when importing a certificate with CSC_LINK.')
    }
  } else if (!findMacReleaseSigningIdentity(teamId)) {
    throw new Error(
      'Install a valid Developer ID Application certificate with its private key for APPLE_TEAM_ID, or provide CSC_LINK + CSC_KEY_PASSWORD.'
    )
  }
} catch (error) {
  console.error(error.message)
  process.exit(1)
}
