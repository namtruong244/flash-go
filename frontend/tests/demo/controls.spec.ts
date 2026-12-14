import { expect, test, type APIRequestContext, type Locator } from '@playwright/test'

test('YLabx, nAag3: theme form controls and retain keyboard input and form validation', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/settings/study')
  const zone = page.getByRole('combobox', { name: 'Time zone' })
  await expect(zone).toHaveCSS('border-radius', '9px')
  await expect(zone).toHaveCSS('height', '53px')
  await expect(zone).toHaveCSS('background-image', /svg/)
  await zone.selectOption('UTC')
  await expect(zone).toHaveValue('UTC')
  await expect(page.getByLabel('Interface language')).toBeDisabled()
  const reminder = page.getByRole('switch', { name: 'Daily reminder' })
  await expect(reminder).toHaveCSS('width', '46px')
  await expect(reminder).toHaveCSS('height', '26px')
  const original = await reminder.isChecked()
  await reminder.press('Space')
  await expect(reminder).toBeChecked({ checked: !original })
  await expect(reminder).toHaveCSS('outline-style', 'solid')
  await reminder.press('Space')
  await expect(reminder).toBeChecked({ checked: original })
  const goal = page.getByLabel('Daily goal (minutes)')
  await goal.fill('')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(goal).toBeFocused()
  await page.getByRole('link', { name: 'FSRS scheduling' }).click()
  const rail = page.getByRole('slider', { name: 'Desired retention' })
  await rail.press('Home')
  await rail.press('ArrowRight')
  await expect(rail).toHaveValue('71')
  await expect(rail).toHaveAttribute('aria-valuetext', '71%')
  await rail.press('End')
  await expect(rail).toHaveValue('99')
  await expect(rail).toHaveCSS('--progress', '1')
  await page.getByRole('button', { name: 'New preset' }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Create preset' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  for (const width of [1440, 1081, 768, 390]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
})

test('yRwrN, g5Cavf: row selection, keyboard file chooser and replacement', async ({ page }) => {
  await page.goto('/notes')
  const check = page.locator('tbody').getByRole('checkbox').first()
  await expect(check).toHaveCSS('width', '17px')
  await expect(check).toHaveCSS('border-radius', '4px')
  await check.press('Space')
  await expect(check).toBeChecked()
  await expect(check).toHaveCSS('background-image', /svg/)
  await expect(page.getByText('1 selected')).toBeVisible()
  await page.goto('/decks')
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  const modal = page.getByRole('dialog')
  const input = modal.locator('input[type=file]')
  await expect(input).toHaveAccessibleName('CSV or TSV with column headings')
  const selecting = page.waitForEvent('filechooser')
  await input.press('Enter')
  await (
    await selecting
  ).setFiles({ name: 'travel.csv', mimeType: 'text/csv', buffer: Buffer.from('Front,Back\nA,B') })
  await expect(modal.getByText('travel.csv')).toBeVisible()
  await expect(modal.getByText('Replace file')).toBeVisible()
  await input.setInputFiles({
    name: 'birds.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Front,Back\nC,D'),
  })
  await expect(modal.getByText('birds.csv')).toBeVisible()
  await expect(modal.getByText('travel.csv')).toHaveCount(0)
  await expect(modal.getByRole('button', { name: 'Map columns' })).toBeEnabled()
})

// Exercise the real upload and attached player without treating the test tone
// as a pronunciation result in the user-facing search.
async function attachAudioFixture(request: APIRequestContext, finder: Locator) {
  const fixture = await request.get('/v1/demo/audio', { headers: { Authorization: 'Bearer dev' } })
  expect(fixture.ok()).toBe(true)
  await finder.getByLabel('Or upload audio', { exact: true }).setInputFiles({
    name: 'player-fixture.wav',
    mimeType: 'audio/wav',
    buffer: await fixture.body(),
  })
  await finder.getByRole('button', { name: 'Use audio', exact: true }).click()
  await expect(finder).toHaveCount(0)
}

test('RmBdC: compact audio previews play and seek by keyboard without submitting a note', async ({
  page,
  request,
}) => {
  // Record browser state on a failed assertion without altering player behavior.
  const network: string[] = []
  page.on('response', async (response) => {
    if (!new URL(response.url()).pathname.startsWith('/v1/demo/media/')) return
    network.push(
      `${response.status()} ${await response.request().headerValue('range')} ${await response.headerValue('content-range')}`,
    )
  })
  const playbackEvents: string[] = []
  page.on('console', (entry) => {
    if (entry.text().startsWith('Audio QA: ')) playbackEvents.push(entry.text().slice(10))
  })
  await page.addInitScript(() => {
    const describe = (el: HTMLMediaElement, name: string) =>
      console.debug(
        'Audio QA: ' +
          JSON.stringify({
            name,
            paused: el.paused,
            ended: el.ended,
            seeking: el.seeking,
            currentTime: el.currentTime,
            duration: el.duration,
            readyState: el.readyState,
            error: el.error && { code: el.error.code, message: el.error.message },
          }),
      )
    for (const name of [
      'loadedmetadata',
      'play',
      'playing',
      'pause',
      'ended',
      'seeking',
      'seeked',
      'error',
    ]) {
      document.addEventListener(
        name,
        (event) => {
          if (event.target instanceof HTMLAudioElement && event.target.closest('#note'))
            describe(event.target, name)
        },
        true,
      )
    }
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      const result = play.call(this)
      if (this instanceof HTMLAudioElement && this.closest('#note')) {
        describe(this, 'play()')
        void result.catch((error: Error) =>
          describe(this, 'play rejection: ' + error.name + ': ' + error.message),
        )
      }
      return result
    }
  })
  await page.goto('/notes/new?type=basic')
  const form = page.locator('#note')
  await form.getByLabel('Front *', { exact: true }).fill('bird')
  await form.getByRole('button', { name: 'Find audio' }).click()
  const dialog = page.getByRole('region', { name: 'Find audio' })
  await attachAudioFixture(request, dialog)
  const audio = form.locator('audio')
  await expect(audio).toHaveCount(1)
  await expect(audio).toHaveJSProperty('controls', false)
  await form.getByRole('button', { name: 'Play audio' }).press('Space')
  try {
    // The 750ms fixture must actually play without a media error. Checking
    // ended alone is insufficient: Firefox may end after an output error.
    await expect
      .poll(() => audio.evaluate((node) => (node as HTMLAudioElement).played.length))
      .toBeGreaterThan(0)
    await expect(audio).toHaveJSProperty('ended', true)
    await expect(audio).toHaveJSProperty('error', null)
    const seek = form.getByRole('slider', { name: 'Seek audio' })
    await seek.press('Home')
    await expect(audio).toHaveJSProperty('currentTime', 0)
    await expect(audio).toHaveJSProperty('seeking', false)
    await expect(audio).toHaveJSProperty('ended', false)
    await form.getByRole('button', { name: 'Play audio' }).press('Space')
    await expect(audio).toHaveJSProperty('ended', true)
    await expect(audio).toHaveJSProperty('error', null)
    await expect(page).toHaveURL(/\/notes\/new/)
    await expect(form.getByRole('alert')).toHaveText([])
  } catch (e) {
    console.error('Audio QA events:\n' + playbackEvents.join('\n'))
    console.error('Audio QA demo HTTP: ' + JSON.stringify(network))
    throw e
  }
})

test('compact audio stays quiet during a failed preload and reports explicit playback failure', async ({
  page,
  request,
}) => {
  await page.goto('/notes/new?type=basic')
  const form = page.locator('#note')
  await form.getByLabel('Front *', { exact: true }).fill('perch')
  await page.route('**/v1/demo/media/*', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ status: 404 }) : route.continue(),
  )
  await form.getByRole('button', { name: 'Find audio' }).click()
  const finder = page.getByRole('region', { name: 'Find audio' })
  await attachAudioFixture(request, finder)
  const audio = form.locator('audio')
  await expect.poll(() => audio.evaluate((node) => Boolean((node as HTMLAudioElement).error))).toBe(true)
  await expect(form.getByRole('alert')).toHaveText([])
  await form.getByRole('button', { name: 'Play audio' }).click()
  await expect(form.getByRole('alert')).toHaveText('This preview is unavailable.')
})
