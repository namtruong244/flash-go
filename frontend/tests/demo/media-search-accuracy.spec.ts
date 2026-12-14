import { expect, test } from '@playwright/test'

test('demo audio search does not reuse a sample after changing the query or language', async ({
  page,
}) => {
  await page.goto('/notes/new?type=basic')
  const editor = page.locator('#note')
  await editor.getByLabel('Front *', { exact: true }).fill('bird')
  await editor.getByRole('button', { name: 'Find audio', exact: true }).click()
  const audio = page.getByRole('region', { name: 'Find audio' })
  const audioSearch = audio.getByRole('textbox', { name: 'Audio search' })
  await expect(audioSearch).toHaveValue('bird')
  const audioSubmit = audio.getByRole('button', { name: 'Search', exact: true })
  await audioSubmit.click()
  await expect(audio.getByRole('button', { name: 'Use sample audio' })).toBeEnabled()
  await expect(
    audio.getByRole('button', { name: 'Select Demo test tone (not pronunciation)' }),
  ).toBeVisible()
  await audioSearch.fill('spaceship')
  await expect(audio.getByRole('button', { name: 'Use audio', exact: true })).toBeDisabled()
  await expect(audio.locator('audio')).toHaveCount(0)
  await audioSubmit.click()
  await expect(audio.getByText(/No audio found\. Demo only/)).toBeVisible()
  await audioSearch.fill('bird')
  await audio.getByRole('combobox', { name: 'Language' }).selectOption('ja')
  await audioSubmit.click()
  await expect(audio.getByText(/No audio found\. Demo only/)).toBeVisible()
  await expect(audio.getByRole('button', { name: 'Use audio', exact: true })).toBeDisabled()
})
