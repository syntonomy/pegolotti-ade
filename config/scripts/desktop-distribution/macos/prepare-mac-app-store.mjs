#!/usr/bin/env node

import { inspectMasBuildEnvironment } from './mas-build-environment.mjs'

try {
  const args = process.argv.slice(2)
  if (args.some((arg) => arg !== '--development')) {
    throw new Error('Only --development is supported')
  }
  const report = await inspectMasBuildEnvironment({ development: args.includes('--development') })
  console.log(JSON.stringify(report, null, 2))
  process.exitCode = report.ready ? 0 : 1
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
