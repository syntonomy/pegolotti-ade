#!/usr/bin/env node

import { readWindowsReleaseSigningOptions } from './windows-release-credentials.cjs'

try {
  readWindowsReleaseSigningOptions()
} catch (error) {
  console.error(error.message)
  process.exit(1)
}
