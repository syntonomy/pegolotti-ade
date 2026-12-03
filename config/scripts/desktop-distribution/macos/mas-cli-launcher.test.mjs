import { chmod, copyFile, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runProcess } from '@orca/process-host'
import { expect, it } from 'vitest'

it.skipIf(process.platform !== 'darwin')(
  'runs Store tools with the bundled Node instead of a session redirect',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'pegolotti-mas-cli.noindex-'))
    try {
      const resources = join(await realpath(root), 'Fixture.app/Contents/Resources')
      const bin = join(resources, 'bin')
      const runtimeBin = join(resources, 'node-runtime/bin')
      await mkdir(bin, { recursive: true })
      await mkdir(runtimeBin, { recursive: true })
      const launcher = join(bin, 'orca')
      await copyFile(resolve('resources/darwin/bin/orca'), launcher)
      await writeFile(
        join(resources, 'pegolotti-distribution.json'),
        '{"channel":"mac-app-store"}\n'
      )
      const node = join(runtimeBin, 'node')
      await writeFile(node, '#!/bin/bash\nprintf "%s\\n" "$@"\n')
      await chmod(node, 0o755)
      const redirect = join(root, 'external-cli')
      const externalMarker = join(root, 'external-was-run')
      await writeFile(redirect, '#!/bin/bash\ntouch "$EXTERNAL_MARKER"\nexit 9\n')
      await chmod(redirect, 0o755)
      const result = await runProcess({
        program: '/bin/bash',
        args: [launcher, 'skills', 'list'],
        env: { ...process.env, ORCA_CLI_COMMAND: redirect, EXTERNAL_MARKER: externalMarker },
        timeoutMs: 10000
      })
      expect(result.code).toBe(0)
      expect(result.stdout.trim().split('\n')).toEqual([
        join(resources, 'app.asar.unpacked/out/cli/index.js'),
        'skills',
        'list'
      ])
      expect(existsSync(externalMarker)).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
)
