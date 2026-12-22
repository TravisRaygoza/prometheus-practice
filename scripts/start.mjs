import { spawnSync } from 'node:child_process'

const engines = process.platform === 'win32'
  ? [['py', '-3'], ['python'], ['python3']]
  : [['python3'], ['python']]
for (const [bin, ...flags] of engines) {
  const probe = spawnSync(bin, [...flags, '-c', 'import sys; sys.exit(sys.version_info < (3, 9))'], {stdio:'ignore'})
  if (probe.status !== 0) continue
  const target = process.argv.includes('--test')
    ? ['unittest', 'discover', '-s', 'tests']
    : ['backend.server', '--open']
  const child = spawnSync(bin, [...flags, '-B', '-m', ...target], {stdio:'inherit'})
  process.exit(child.status ?? (child.signal === 'SIGINT' ? 0 : 1))
}
console.error('Install Python 3.9 or newer and add it to your PATH.')
process.exit(1)
