import { expect, test } from '@playwright/test'

test('offline demo never presents a test tone as a pronunciation', async ({ page }) => {
  await page.goto('/notes/new?type=basic')
  const editor = page.locator('#note')
  await editor.getByLabel('Front *', { exact: true }).fill('bird')
  await editor.getByRole('button', { name: 'Find audio', exact: true }).click()
  const audio = page.getByRole('region', { name: 'Find audio' })
  const audioSearch = audio.getByRole('textbox', { name: 'Audio search' })
  await expect(audioSearch).toHaveValue('bird')
  const audioSubmit = audio.getByRole('button', { name: 'Search', exact: true })
  await audioSubmit.click()
  await expect(audio.getByText(/No audio found for this exact text/)).toBeVisible()
  await expect(audio.locator('audio')).toHaveCount(0)
  await expect(audio.getByRole('button', { name: 'Use audio', exact: true })).toBeDisabled()
  await audioSearch.fill('spaceship')
  await expect(audio.getByRole('button', { name: 'Use audio', exact: true })).toBeDisabled()
  await expect(audio.locator('audio')).toHaveCount(0)
  await audioSubmit.click()
  await expect(audio.getByText(/No audio found for this exact text/)).toBeVisible()
  await audioSearch.fill('bird')
  await audio.getByRole('combobox', { name: 'Language' }).selectOption('ja')
  await audioSubmit.click()
  await expect(audio.getByText(/No audio found for this exact text/)).toBeVisible()
  await expect(audio.getByRole('button', { name: 'Use audio', exact: true })).toBeDisabled()
})

test('matches a full phrase and reads exactly the searched text in the matching device language', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const engine = new EventTarget()
    const calls: Array<{ text: string; lang: string }> = []
    Object.defineProperty(window, 'speechSynthesis', {
      value: Object.assign(engine, {
        getVoices: () => [
          { lang: 'ja-JP', localService: false },
          { lang: 'en-US', localService: true },
          { lang: 'ja-JP', localService: true },
        ],
        speak: (u: SpeechSynthesisUtterance) => {
          calls.push({ text: u.text, lang: u.lang })
          queueMicrotask(() => u.onend?.(new Event('end') as SpeechSynthesisEvent))
        },
        cancel: () => {},
      }),
    })
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      value: class {
        constructor(public text: string) {}
      },
    })
    Object.defineProperty(window, 'testSpeechCalls', { value: calls })
  })
  const queries: string[] = []
  await page.route('**/v1/media/search/audio?*', (route) => {
    const p = new URL(route.request().url()).searchParams
    queries.push(p.get('q') || '')
    return route.fulfill({
      json: {
        results:
          p.get('lang') === 'ja'
            ? []
            : [
                {
                  candidateId: 'wrong',
                  label: 'come',
                  accent: 'us',
                  ipa: '',
                  previewUrl: '/test/wrong.mp3',
                },
                {
                  candidateId: 'exact',
                  label: 'Come Across',
                  accent: 'other',
                  ipa: '',
                  previewUrl: '/test/come%20across-au.mp3',
                },
              ],
      },
    })
  })
  await page.route('**/test/*.mp3', (route) => route.fulfill({ status: 404 }))
  await page.goto('/notes/new?type=basic')
  const editor = page.locator('#note')
  await editor.getByLabel('Front *', { exact: true }).fill('come   across')
  await editor.getByRole('button', { name: 'Find audio', exact: true }).click()
  const audio = page.getByRole('region', { name: 'Find audio' })
  const query = audio.getByRole('textbox', { name: 'Audio search' })
  await query.press('Enter')
  await expect(audio.getByRole('button', { name: 'Select Australian English' })).toBeVisible()
  await expect(audio.getByRole('button', { name: 'Select US English' })).toHaveCount(0)
  await audio.getByRole('button', { name: 'Listen with device voice' }).click()
  await query.fill('猫')
  await audio.getByRole('combobox', { name: 'Language' }).selectOption('ja')
  await query.press('Enter')
  await expect(audio.getByRole('button', { name: 'Use audio', exact: true })).toBeDisabled()
  await audio.getByRole('button', { name: 'Listen with device voice' }).click()
  expect(queries).toEqual(['come across', '猫'])
  expect(
    await page.evaluate(() => Object.getOwnPropertyDescriptor(window, 'testSpeechCalls')?.value),
  ).toEqual([
    { text: 'come across', lang: 'en-US' },
    { text: '猫', lang: 'ja-JP' },
  ])
})
