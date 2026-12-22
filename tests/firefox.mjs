import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const puppeteer = createRequire(import.meta.url)(process.env.PUPPETEER_CORE || 'puppeteer-core')
const root = fileURLToPath(new URL('../', import.meta.url))
export const temp = await mkdtemp(join(tmpdir(), 'practice-workspace-'))
const serve = `
from pathlib import Path
from backend.middleware.session import issue
from backend.server import LocalApp
import sys
directory = Path(sys.argv[1])
with LocalApp(directory, 0) as server:
    print(server.origin + '/practice/#ticket=' + issue(directory / 'tickets'))
    server.serve_forever()
`

// Use the real HTTP adapter and ticket exchange. Each session gets a new
// origin, browser process and profile. Only the disposable study DB survives.
export async function session(name, exercise, model = 'off') {
  const child = spawn(
    'python3',
    ['-B', '-u', '-c', serve, temp],
    {
      cwd: root,
      env: {...process.env, PRACTICE_MODEL: model},
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  )
  const closed = once(child, 'close')
  const channel = createInterface({ input: child.stdout })
  let browser
  try {
    const address = await Promise.race([
      once(channel, 'line').then(([line]) => line),
      closed.then(() => {
        throw Error('Practice server did not start')
      }),
    ])
    assert.ok(/^http:\/\/localhost:\d+\/practice\/#ticket=[\w-]+$/.test(address))
    browser = await puppeteer.launch({
      browser: 'firefox',
      protocol: 'webDriverBiDi',
      headless: true,
      executablePath: process.env.FIREFOX || '/Applications/Firefox.app/Contents/MacOS/firefox',
      userDataDir: join(temp, name),
      extraPrefsFirefox: {
        'ui.prefersReducedMotion': 0,
        'browser.download.dir': temp,
        'browser.download.folderList': 2,
        'browser.download.useDownloadDir': true,
        'browser.helperApps.neverAsk.saveToDisk': 'text/x-python',
      },
      args: ['--no-remote'],
      env: { ...process.env, MOZ_DISABLE_UPDATE_PROCESSING: '1' },
    })
    const page = await browser.newPage()
    await page.setViewport({ width: 1280, height: 860 })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    try {
      await page.goto(address)
    } catch {
      throw Error('Could not navigate to the disposable Practice server')
    }
    const see = (selector) => page.waitForSelector(selector, { timeout: 15000 })
    const text = (selector) => page.$eval(selector, (el) => el.textContent)
    const code = () =>
      page.$$eval('#editor .cm-line', (rows) => rows.map((line) => line.textContent).join('\n'))
    const click = (selector) => page.click(selector)
    const saved = () => see('#saveState[data-state="saved"]')
    try {
      await see('#workspace:not([hidden]) #editor .cm-content')
      assert.equal(await page.evaluate(() => location.hash), '')
      assert.equal(await text('#title'), 'Seed Vault Requests')
      await exercise({ page, see, text, code, click, saved })
      assert.deepEqual(errors, [])
      console.log('PASS', name, await browser.version())
    } catch (e) {
      console.error(
        'Last state',
        await page.evaluate(() =>
          ['opening', 'notice', 'runStatus', 'saveState', 'testBody'].map((id) =>
            document.getElementById(id)?.textContent?.slice(0, 150),
          ),
        ),
      )
      throw e
    }
  } finally {
    await browser?.close()
    channel.close()
    child.kill()
    await closed
  }
}
