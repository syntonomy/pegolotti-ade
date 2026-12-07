import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runProcess } from '@orca/process-host'
import { resolveConfig } from 'electron-vite'
import { build } from 'vite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const projectDir = resolve(import.meta.dirname, '../..')
const require = createRequire(import.meta.url)
const requireFromBuilder = createRequire(require.resolve('electron-builder/package.json'))
const { createPackage } = requireFromBuilder('@electron/asar')
let outputDir: string

beforeAll(async () => {
  outputDir = mkdtempSync(join(tmpdir(), 'pegolotti-program-runtime-'))
  symlinkSync(join(projectDir, 'node_modules'), join(outputDir, 'node_modules'), 'junction')
  const configFile = join(outputDir, 'electron.vite.config.ts')
  writeFileSync(
    configFile,
    `export { default } from ${JSON.stringify(join(projectDir, 'electron.vite.config.ts'))}`
  )
  const resolved = await resolveConfig({ configFile }, 'build', 'production')
  const main = resolved.config?.main
  if (!main?.build) {
    throw new Error('Expected main-process build config')
  }
  await build({
    ...main,
    logLevel: 'silent',
    build: {
      ...main.build,
      outDir: join(outputDir, 'app', 'out', 'main'),
      sourcemap: false,
      rolldownOptions: {
        ...main.build.rolldownOptions,
        input: join(projectDir, 'src/main/pegolotti/connector-program-runtime.ts'),
        output: { format: 'cjs', entryFileNames: 'connector-program-runtime.cjs' }
      }
    }
  })
  rmSync(join(outputDir, 'node_modules'), { recursive: true, force: true })
  await createPackage(join(outputDir, 'app'), join(outputDir, 'app.asar'))
})

afterAll(() => {
  if (outputDir) {
    rmSync(outputDir, { recursive: true, force: true })
  }
})

it('executes a supplier program with nested HTML from the production ASAR without node_modules', async () => {
  const source = `
    const response = broker.read('/products');
    return broker.select(response.body, {tag: 'article'}).map(article => ({
      id: article.attributes['data-id'],
      name: broker.select(article.html, {className: 'name'})[0].text
    }));
  `
  const html = '<article data-id="20"><span class="name">Tiramisu &amp; cacao</span></article>'
  const script = `
    const { runConnectorProgram } = require(process.argv[1]);
    runConnectorProgram({source: ${JSON.stringify(source)}}, {}, {
      read: async () => ({body: ${JSON.stringify(html)}})
    }).then(result => process.stdout.write(JSON.stringify(result)))
      .catch(error => { console.error(error); process.exitCode = 1 });
  `
  const result = await runProcess({
    program: require('electron'),
    args: [
      '-e',
      script,
      join(outputDir, 'app.asar', 'out', 'main', 'connector-program-runtime.cjs')
    ],
    cwd: outputDir,
    env: {
      ...process.env,
      ORCA_BACKGROUND_LAUNCH: '1',
      ELECTRON_RUN_AS_NODE: '1',
      NODE_PATH: '',
      NODE_OPTIONS: ''
    },
    timeoutMs: 20000
  })
  expect(result.code, result.stderr).toBe(0)
  expect(result.timedOut).toBe(false)
  expect(JSON.parse(result.stdout)).toEqual([{ id: '20', name: 'Tiramisu & cacao' }])
})
