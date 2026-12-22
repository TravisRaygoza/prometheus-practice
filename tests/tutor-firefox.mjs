// Explicitly opt in. Only a synthetic practice question is sent to the selected model.
import { session, temp } from './firefox.mjs'
import { rm } from 'node:fs/promises'
import assert from 'node:assert/strict'

try {
  assert.ok(process.env.PRACTICE_MODEL && process.env.PRACTICE_MODEL !== 'off')
  await session('optional-tutor', async ({page, see, code}) => {
    const before = await code()
    await see('#chatInput:enabled')
    await page.type('#chatInput', 'In Seed Vault Requests, the stock is 3, capacity is 5, and the next change is +4. What stock remains? Give one sentence.')
    const answer = page.waitForResponse(async response => {
      if (!new URL(response.url()).pathname.startsWith('/api/practice/chat/') || response.status() !== 200)
        return false
      const data = await response.json()
      return data.model === process.env.PRACTICE_MODEL && data.status !== 'running'
    }, {timeout: 135000})
    await page.keyboard.press('Enter')
    const result = await (await answer).json()
    assert.equal(result.status, 'completed', result.error)
    assert.ok(result.text)
    await see('[data-role=assistant]:not([aria-busy])')
    assert.equal(await code(), before)
    console.log('Inspect the tutor answer for correctness:', result.text.slice(0, 270))
    assert.match(result.text,/\b(3|three)\b/i, 'A declined request must leave stock at three.')
    assert.doesNotMatch(result.text,/remains (?:at )?(7|seven)\b/i)
  }, process.env.PRACTICE_MODEL)
} finally {
  await rm(temp, {recursive:true,force:true})
}
