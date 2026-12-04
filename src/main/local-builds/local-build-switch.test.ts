import { mkdtemp, open, rm, writeFile, type FileHandle } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { LOCAL_BUILD_COMPATIBILITY_CONTRACT } from '../../shared/remote-runtime/orcad-distribution/local-build-compatibility-contract'
import type { LocalBuildCandidate } from './local-build-candidate'

const { showOpenDialog, showMessageBox, loadCandidate } = vi.hoisted(() => ({
  showOpenDialog: vi.fn(),
  showMessageBox: vi.fn(),
  loadCandidate: vi.fn()
}))
vi.mock('electron', () => ({
  app: { getVersion: () => '1.0.51' },
  dialog: { showOpenDialog, showMessageBox }
}))
vi.mock('./local-build-candidate', () => ({ loadLocalBuildCandidate: loadCandidate }))
vi.mock('./local-build-compatibility', () => ({
  assertLocalBuildCompatibility: async () => ({ liveTerminalCount: 0 })
}))
import { chooseLocalBuild } from './local-build-switch'

it('closes the selected artifact on failure or cancellation and hands off an open artifact on confirmation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orca-local-build-selection-'))
  const files: FileHandle[] = []
  const artifact = join(directory, 'local-build.zip')
  await writeFile(artifact, 'validated-build')
  const candidate = async (): Promise<LocalBuildCandidate> => {
    const file = await open(artifact, 'r')
    files.push(file)
    return {
      version: '1.0.52',
      compatibility: {
        ...LOCAL_BUILD_COMPATIBILITY_CONTRACT,
        readableStateSchemaVersions: [
          ...LOCAL_BUILD_COMPATIBILITY_CONTRACT.readableStateSchemaVersions
        ],
        attachableDaemonProtocolVersions: [
          ...LOCAL_BUILD_COMPATIBILITY_CONTRACT.attachableDaemonProtocolVersions
        ],
        buildId: 'local-test',
        version: '1.0.52',
        commit: 'test-commit',
        platform: 'darwin',
        architecture: 'arm64'
      },
      manifestContent: '',
      artifacts: new Map([['local-build.zip', { file, size: 15 }]]),
      close: () => file.close()
    }
  }
  showOpenDialog.mockResolvedValue({
    filePaths: [join(directory, 'latest-mac.yml')],
    canceled: false
  })
  try {
    const rejected = await candidate()
    loadCandidate.mockResolvedValueOnce(rejected)
    const failure = new Error('Native confirmation failed')
    showMessageBox.mockRejectedValueOnce(failure)
    await expect(chooseLocalBuild(() => null)).rejects.toBe(failure)
    await expect(rejected.artifacts.get('local-build.zip')!.file.readFile()).rejects.toMatchObject({
      code: 'EBADF'
    })

    const cancelled = await candidate()
    loadCandidate.mockResolvedValueOnce(cancelled)
    showMessageBox.mockResolvedValueOnce({ response: 1 })
    expect(await chooseLocalBuild(() => null)).toBeNull()
    await expect(cancelled.artifacts.get('local-build.zip')!.file.readFile()).rejects.toMatchObject(
      {
        code: 'EBADF'
      }
    )

    loadCandidate.mockResolvedValueOnce(await candidate())
    showMessageBox.mockResolvedValueOnce({ response: 0 })
    const selected = await chooseLocalBuild(() => null)
    expect(await selected?.artifacts.get('local-build.zip')?.file.readFile('utf8')).toBe(
      'validated-build'
    )
  } finally {
    await Promise.all(files.map((file) => file.close()))
    await rm(directory, { recursive: true, force: true })
  }
})
