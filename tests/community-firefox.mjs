import assert from 'node:assert/strict'
import { rm, readFile } from 'node:fs/promises'
import { session, temp } from './firefox.mjs'

const one = JSON.parse(await readFile('problems/foundations.json', 'utf8'))[0]
try {
  await session('community', async ({ page, click, text, code, see }) => {
    const waitTitle = title => page.waitForFunction(
      expected => document.querySelector('#title').textContent === expected, {}, title)
    const choose = async key => {
      await click('#browse')
      const search = '#dialog input[type=search]'
      await see(search)
      await page.type(search, key)
      const row = '#dialog .picker button[data-problem]'
      await page.waitForFunction((sel, key) => {
        const buttons = document.querySelectorAll(sel)
        return buttons.length === 1 && buttons[0].textContent.includes(key)
      }, {}, row, key)
      await click(row)
    }
    assert.ok((await code()).includes('def declined_requests('))
    await click('#collapse')
    await page.keyboard.type('return []')
    await click('#submit')
    await see('#runStatus[data-outcome=failed]')
    await click('#clean')
    await see('#editor .cm-content:focus')
    await page.keyboard.type('stock = 0; out = []')
    await page.keyboard.press('Enter')
    await page.keyboard.type('for i, delta in enumerate(changes):')
    await page.keyboard.press('Enter')
    await page.keyboard.type('if 0 <= stock + delta <= capacity: stock += delta')
    await page.keyboard.press('Enter')
    await page.keyboard.type('else: out.append(i)')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Backspace')
    await page.keyboard.type('return out')
    const passed = await code()
    await click('#submit')
    await see('#saveSolution')
    await click('#saveSolution')
    await see('#solutionName:focus')
    await page.keyboard.type('My practice copy')
    await page.keyboard.press('Enter')
    await see('#dialog:not([open])')
    await page.reload()
    await see('#saveSolution')
    assert.equal(await code(), passed)
    await click('#solutions')
    await see('#article .solution')
    assert.match(await text('#article'), /My practice copy/)
    for (const solution of one.solutions) assert.ok((await text('#article')).includes(solution.title))
    await click('#ghost')
    await see('#ghostTools:not([hidden])')
    assert.equal(await text('#ghostSource option:checked'), 'Saved · My practice copy')
    await choose('W1-01')
    await waitTitle('Four SKUs that fill a pallet exactly')
    assert.match(await text('#article'),/LeetCode #18/)
    await click('#nextProblem')
    await waitTitle('Seats scanned twice at the gate')
    await choose('W8-10')
    await waitTitle('Expanding a compressed config macro')
    await click('#browse')
    await see('#exploreLeetCode')
    await click('#exploreLeetCode')
    await see('#dialog [data-lc]')
    await page.keyboard.press('Escape')
  })
} finally {
  await rm(temp, {recursive:true, force:true})
}
