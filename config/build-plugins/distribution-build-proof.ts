import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import type { Plugin } from 'vite'

const { resolveDistributionChannel, writeDistributionBuildProof, javascriptOutputFiles } =
  createRequire(import.meta.url)('../pegolotti-distribution-build.cjs')

export function createDistributionBuildProof(
  target: 'main' | 'preload' | 'renderer',
  sourceCommit: string
): Plugin {
  const channel: string = resolveDistributionChannel()
  return {
    name: 'pegolotti-distribution-build-proof',
    writeBundle: {
      order: 'post',
      sequential: true,
      handler(options) {
        const directory = options.dir ?? (options.file ? dirname(options.file) : undefined)
        if (!directory) {
          throw new Error('Distribution build proofs require written JavaScript output')
        }
        writeDistributionBuildProof({
          directory,
          target,
          sourceCommit,
          channel,
          files: javascriptOutputFiles(directory)
        })
      }
    }
  }
}
