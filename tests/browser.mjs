// Optional regression checks for the built pad. Use only temporary sessions.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createPadServer } from '../pad/server.mjs'

const { chromium } = await import(process.argv[2] ? pathToFileURL(process.argv[2]) : 'playwright')
const browser = await chromium.launch({ channel: 'chrome' })
const root = await mkdtemp(join(tmpdir(), 'pad-browser-'))

async function check(language, program) {
  const sessionName = '20261213-090000-example-' + language
  const work = join(root, '_local', 'sessions', sessionName, 'work')
  const entry = join(work, 'main.' + language)
  await mkdir(work, { recursive: true })
  await writeFile(entry, program('original'))
  await writeFile(join(work, 'notes.txt'), 'Notes')
  const server = createPadServer({ projectRoot: root, sessionName })
  const page = await browser.newPage()
  page.setDefaultTimeout(8000)
  const button = name => page.getByRole('button', { name, exact: true })
  const editor = page.locator('.cm-content')
  async function append(text) {
    await editor.click()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+End' : 'Control+End')
    await page.keyboard.insertText(text)
  }
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    await page.goto('http://127.0.0.1:' + server.address().port)
    await editor.waitFor()

    // An edit between polls must stop the first run and refresh the editor.
    await writeFile(entry, program('changed'))
    await button('Run').click()
    await page.getByText(/Review the changes and run again/).waitFor()
    assert.match(await editor.innerText(), /changed/)
    await button('Run').click()
    await page.locator('pre').getByText(/changed/).waitFor()

    // Lose a save reply after the server accepts the write.
    let dropped = false
    await page.route('**/api/file?*', async route => {
      if (dropped || route.request().method() !== 'POST') return route.continue()
      const response = await route.fetch()
      assert.equal(response.status(), 200)
      dropped = true
      await route.abort()
    })
    const comment = language === 'py' ? ' # ' : ' // '
    await append(comment + 'first')
    await page.getByText('Saved', { exact: true }).waitFor()
    assert.ok(dropped)
    await append(' second')
    await button('Run').click()
    await page.locator('.success').waitFor()
    assert.match(await readFile(entry, 'utf8'), /first second/)
    await page.getByTitle('notes.txt').click()
    await page.locator('.path', { hasText: 'notes.txt' }).waitFor()

    // A polling error must clear after a successful refresh.
    await page.route('**/api/session', route => route.abort(), { times: 1 })
    const warning = page.getByText(/Could not refresh the files/)
    await warning.waitFor()
    await warning.waitFor({ state: 'hidden' })

    // Keep conflicting edits available even if Draw fails to load.
    await append(' local')
    await writeFile(join(work, 'notes.txt'), 'external')
    const recovery = page.getByText(/Copy your edits/)
    await recovery.waitFor()
    await page.getByTitle('main.' + language, { exact: true }).click()
    await page.route('**/Drawing-*.js', route => route.abort())
    await button('Draw').click()
    await page.getByText(/Draw is unavailable/).waitFor()
    await button('Code').click()
    await recovery.waitFor()
    assert.match(await editor.innerText(), /Notes local/)
    assert.equal(await readFile(join(work, 'notes.txt'), 'utf8'), 'external')
    console.log('Browser checks passed for', language)
  } finally {
    await page.close()
    server.close()
  }
}

try {
  await cp('pad/dist', join(root, 'pad', 'dist'), { recursive: true })
  await check('py', text => 'print("' + text + '")')
  await check('ts', text => 'console.log("' + text + '")')
} finally {
  await browser.close()
  await rm(root, { recursive: true, force: true })
}
