import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { join, dirname } from 'node:path'
import { readFileSync, mkdirSync, writeFileSync, renameSync } from 'node:fs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const cache = join(root, 'dist')
mkdirSync(cache, {recursive:true})
const { build } = createRequire(import.meta.url)('esbuild')
const result = await build({
  absWorkingDir: root,
  entryPoints: ['frontend/pages/workspace.ts'],
  bundle: true,
  format: 'esm',
  target: 'firefox125',
  write: false,
  legalComments: 'eof',
  outdir: cache,
  minify: true,
  logLevel: 'warning',
})
const bridge = readFileSync(join(root, 'execution/checks.py'), 'utf8')
if (/<\/script/i.test(bridge)) throw Error('Unsafe worker source')
const runner = readFileSync(join(root, 'execution/runner.html'), 'utf8')
  .replace('\n</script>', () => '\n' + bridge + '\n</script>')
if (!runner.includes('def practice_run(')) throw Error('Missing exercise runner')
for (const file of [...result.outputFiles, { path: join(cache, 'runner.html'), contents: runner }]) {
  const temp = file.path + '.' + process.pid
  writeFileSync(temp, file.contents)
  renameSync(temp, file.path)
}
