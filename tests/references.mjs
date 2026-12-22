// Execute only the repository's reviewed references against the built Python
// harness. Real Firefox checks separately cover the iframe and editor.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))
const cache = join(cwd, 'dist')
const root = join(cwd, 'node_modules/pyodide')
const { loadPyodide } = await import(pathToFileURL(join(root, 'pyodide.mjs')))
const py = await loadPyodide({ indexURL: root })
const runner = readFileSync(join(cache, 'runner.html'), 'utf8')
const harness = runner.match(/<script type="text\/plain" id="harness">([\s\S]+?)<\/script>/)
if (!harness) throw Error('Build runner.html first')
py.runPython(harness[1])
const setup = `
import json, sys
from problems.library import fixture, evaluate
from problems.registry import ALL_TASKS
rows = [(t, s, c) for t in ALL_TASKS.values() if t.VARIANT != 'discussion' for s in t.SOLUTIONS for c in t.SUITE]
`
function fixtures(code, input) {
  return execFileSync(process.env.PYTHON || 'python3', ['-B', '-c', setup + code], {
    cwd,
    encoding: 'utf8',
    input,
    maxBuffer: 32 * 1024 * 1024,
  })
}
const tasks = fixtures(`
json.dump([dict(runner=t.RUNNER, code=s['code'], inputs=dict(fixture=fixture(t,c))) for t,s,c in rows],sys.stdout)
`)
py.globals.set('_fixtures', tasks)
const results = py.runPython(
  'json.dumps([json.loads(check(json.dumps(case))) for case in json.loads(_fixtures)])',
)
const report = fixtures(
  `
outputs = json.load(sys.stdin)
if len(outputs) != len(rows):
    sys.exit('Missing worker results')
for (task, solution, case), out in zip(rows,outputs):
    result = evaluate(task,case,out)
    if not result["passed"]:
        sys.exit(str((task.ID, solution["title"], case["id"], result)))
print(len(outputs), "passing reference cases across", len(set(t.ID for t, _, _ in rows)), "exercises including offline variations")
`,
  results,
)
console.log('Pyodide', py.version, report.trim())
