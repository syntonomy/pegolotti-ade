import { expect, it } from 'vitest'
import { awaitPublicationCaptureCondition } from './store-publication-capture-phases.mjs'

it('waits for the ready reading after an asynchronous false reading', async () => {
  const missing = Promise.withResolvers()
  const readyRequested = Promise.withResolvers()
  const ready = Promise.withResolvers()
  let initialReading = true
  const result = awaitPublicationCaptureCondition(
    'fixture-readiness',
    async () => {
      if (initialReading) {
        initialReading = false
        return missing.promise
      }
      readyRequested.resolve()
      return ready.promise
    },
    (value) => value === true,
    5000
  )
  try {
    missing.resolve(false)
    await Promise.race([
      readyRequested.promise,
      result.then(() => {
        throw new Error('The condition completed before the ready reading was available')
      })
    ])
    ready.resolve(true)
    expect(await result).toBe(true)
  } finally {
    ready.resolve(true)
  }
})
