#!/usr/bin/env node

import { createRequire } from 'node:module'
import { inspectMicrosoftStoreBuildEnvironment } from './microsoft-store-build-settings.cjs'

try {
  if (process.argv.length > 2) {
    throw new Error('Microsoft Store preparation does not accept arguments.')
  }
  const report = inspectMicrosoftStoreBuildEnvironment()
  if (report.configurationReady) {
    const require = createRequire(import.meta.url)
    const { validateConfiguration } = require('app-builder-lib/out/util/config/config')
    const previous = process.env.PEGOLOTTI_DISTRIBUTION
    process.env.PEGOLOTTI_DISTRIBUTION = 'microsoft-store'
    try {
      await validateConfiguration(require('../../../electron-builder.microsoft-store.cjs'), {
        isEnabled: false
      })
      report.checks.configurationSchema = 'passed'
    } finally {
      if (previous === undefined) {
        delete process.env.PEGOLOTTI_DISTRIBUTION
      } else {
        process.env.PEGOLOTTI_DISTRIBUTION = previous
      }
    }
  }
  console.log(JSON.stringify(report, null, 2))
  process.exitCode = report.configurationReady ? 0 : 1
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
