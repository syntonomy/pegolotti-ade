#!/usr/bin/env node

import { resolve } from 'node:path'
import { runProcessSync } from '@orca/process-host'
import { describeProcessFailure } from '../tool-invocation/process-failure-message.mjs'
import { isDirectInvocation } from '../tool-invocation/script-entry-detection.mjs'
import { releaseArguments } from './pegolotti-release-artifacts.mjs'
import { verifyPegolottiRelease } from './verify-pegolotti-release.mjs'

function gh(args) {
  const result = runProcessSync({
    program: 'gh',
    args,
    env: { ...process.env, GH_HOST: 'github.com' },
    timeoutMs: 30 * 60_000
  })
  if (result.code !== 0 || result.signal || result.timedOut) {
    throw new Error(`GitHub CLI failed: ${describeProcessFailure(result)}`)
  }
  return result.stdout.trim()
}

function release(repository, tag) {
  const selected = gh([
    'api',
    `repos/${repository}/releases?per_page=100`,
    '--paginate',
    '--jq',
    `.[] | select(.tag_name == ${JSON.stringify(tag)})`
  ])
  return selected ? JSON.parse(selected) : null
}

function assertSourceTag(repository, tag, ref) {
  const cwd = resolve(import.meta.dirname, '../../..')
  const status = runProcessSync({
    program: 'git',
    args: ['status', '--porcelain'],
    cwd,
    timeoutMs: 30_000
  })
  if (status.code !== 0 || status.signal || status.timedOut || status.stdout.trim()) {
    throw new Error(
      'Commit all source changes and new files before publishing a release from its clean tagged checkout.'
    )
  }
  let object = ref.object
  if (object.type === 'tag') {
    object = JSON.parse(gh(['api', `repos/${repository}/git/tags/${object.sha}`])).object
  }
  const source = runProcessSync({
    program: 'git',
    args: ['rev-parse', 'HEAD'],
    cwd,
    timeoutMs: 30_000
  })
  if (
    source.code !== 0 ||
    source.signal ||
    source.timedOut ||
    object?.type !== 'commit' ||
    object.sha !== source.stdout.trim()
  ) {
    throw new Error(
      `The remote source tag ${tag} must point to the current checkout's release commit.`
    )
  }
}

function assertDraft(current, options) {
  if (current?.draft !== true || current.tag_name !== options.tag || current.prerelease !== false) {
    throw new Error(
      `Expected an unpublished stable draft for ${options.tag}; refusing to replace a published release.`
    )
  }
}

function assertUploadedAssets(current, assets) {
  if (current.assets.length !== assets.length) {
    throw new Error(
      'The draft contains additional assets that were not validated locally; refusing to publish it.'
    )
  }
  for (const file of assets) {
    const uploaded = current.assets.filter((asset) => asset.name === file.name)
    if (
      uploaded.length !== 1 ||
      uploaded[0].size !== file.size ||
      uploaded[0].digest !== `sha256:${file.sha256}`
    ) {
      throw new Error(
        `GitHub asset missing or SHA256/size differs: ${file.name}. The release remains a draft.`
      )
    }
  }
}

export async function publishPegolottiRelease(options) {
  const artifacts = await verifyPegolottiRelease(options)
  const { repository, assets } = artifacts
  const repo = JSON.parse(gh(['api', `repos/${repository}`]))
  if (repo.private !== false) {
    throw new Error(
      `The update repository ${repository} must be public so installed applications can download releases without a token.`
    )
  }
  const ref = JSON.parse(gh(['api', `repos/${repository}/git/ref/tags/${options.tag}`]))
  if (ref.ref !== `refs/tags/${options.tag}` || !/^[0-9a-f]{40}$/.test(ref.object?.sha ?? '')) {
    throw new Error(
      `Create and push the source tag ${options.tag} before publishing its artifacts.`
    )
  }
  assertSourceTag(repository, options.tag, ref)
  let current = release(repository, options.tag)
  if (!current) {
    gh([
      'release',
      'create',
      options.tag,
      '--repo',
      repository,
      '--verify-tag',
      '--draft',
      '--title',
      `Pegolotti ADE ${options.version}`,
      '--notes',
      `Pegolotti ADE ${options.version}`
    ])
    current = release(repository, options.tag)
  }
  assertDraft(current, options)
  gh([
    'release',
    'upload',
    options.tag,
    '--repo',
    repository,
    '--clobber',
    ...assets.map((file) => file.path)
  ])
  current = release(repository, options.tag)
  assertDraft(current, options)
  assertUploadedAssets(current, assets)
  const finalRef = JSON.parse(gh(['api', `repos/${repository}/git/ref/tags/${options.tag}`]))
  if (finalRef.object?.sha !== ref.object.sha) {
    throw new Error('Source tag changed during upload; the release remains a draft.')
  }
  if (options.draft) {
    console.log(`Verified draft: ${current.html_url}`)
    return
  }
  gh([
    'release',
    'edit',
    options.tag,
    '--repo',
    repository,
    '--draft=false',
    '--prerelease=false',
    '--latest'
  ])
  console.log(`Published: ${current.html_url}`)
}

if (isDirectInvocation(import.meta.url, process.argv[1])) {
  try {
    await publishPegolottiRelease(releaseArguments(process.argv.slice(2), { publishing: true }))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
