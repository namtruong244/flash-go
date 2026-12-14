import { test, expect, type Page, type Locator } from '@playwright/test'

// Observe actual CSS events in the rendered app, rather than assuming that
// transition-duration means an animation was triggered. Time measurements are
// evidence, not thresholds: the CI renderer and its compositor are not users' devices.
function stats(ms: number[]) {
  if (!ms.length) return { count: 0 }
  const sorted = ms.slice().sort((a, b) => a - b)
  const q = (p: number) => +sorted[Math.ceil(sorted.length * p) - 1].toFixed(2)
  return {
    count: ms.length,
    median: q(0.5),
    p95: q(0.95),
    max: q(1),
    above50: ms.filter((t) => t > 50).length,
  }
}
async function ready(page: Page) {
  await page.goto('/decks', { waitUntil: 'domcontentloaded' })
  await expect(page.locator('.local-demo-banner')).toBeVisible({ timeout: 15000 })
  await expect(page.getByRole('button', { name: 'Create deck', exact: true })).toBeVisible({
    timeout: 15000,
  })
  await page.evaluate(() => document.fonts.ready)
}
// Real animation events, even when the entrance ends before the next
// Playwright round trip. Keep names separately: WebKit can retarget a
// ::backdrop event to the dialog without setting pseudoElement.
async function recordEntrances(page: Page) {
  await page.addInitScript(() => {
    document.addEventListener('animationstart', (event) => {
      if (!event.pseudoElement && event.target instanceof HTMLElement) {
        event.target.dataset.entrance = event.animationName
        const names = new Set(event.target.dataset.entrances?.split(' ') ?? [])
        names.add(event.animationName)
        event.target.dataset.entrances = Array.from(names).join(' ')
        if (event.animationName === 'fg-layer-in')
          event.target.dataset.openingOpacity = getComputedStyle(event.target).opacity
      }
    })
  })
}

for (const preference of ['no-preference', 'reduce'] as const) {
  test('mobile page and surface entrances restore keyboard focus: ' + preference, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ reducedMotion: preference })
    await recordEntrances(page)
    const check = async (element: Locator, name: string) => {
      await expect(element).toBeVisible()
      if (preference === 'reduce') {
        await expect(element).toHaveCSS('animation-name', 'none')
        await expect(element).not.toHaveAttribute('data-entrances')
      } else {
        await expect(element).toHaveCSS('animation-name', name)
        await expect(element).toHaveAttribute('data-entrances', new RegExp(`(?:^| )${name}(?: |$)`))
        if (name === 'fg-layer-in') await expect(element).toHaveAttribute('data-opening-opacity', '1')
      }
    }
    await page.goto('/')
    await check(page.locator('.study-panel'), 'fg-arrive')
    const nav = page.getByRole('navigation')
    const marker = (n: string) =>
      nav
        .getByRole('link', { name: n, exact: true })
        .evaluate((el) => getComputedStyle(el, '::after').animationName)
    expect(await marker('Study')).toBe(preference === 'reduce' ? 'none' : 'fg-nav-mark')
    await page.getByRole('navigation').getByRole('link', { name: 'Decks' }).click()
    await check(page.locator('.deck-card').first(), 'fg-lift')
    expect(await marker('Decks')).toBe(preference === 'reduce' ? 'none' : 'fg-nav-mark')
    await expect(page.locator('.deck-card').first()).toHaveCSS(
      'animation-duration',
      preference === 'reduce' ? '0s' : '0.28s',
    )
    const create = page.getByRole('button', { name: 'Create deck', exact: true })
    await create.press('Enter')
    await check(page.getByRole('dialog'), 'fg-layer-in')
    await page.keyboard.press('Escape')
    await expect(create).toBeFocused()
    const profile = page.getByRole('button', { name: 'Profile menu' })
    await profile.press('Enter')
    await check(page.locator('.profile .popover'), 'fg-layer-in')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await page.keyboard.press('Escape')
    await expect(profile).toBeFocused()
  })
}

async function hoverProbe(page: Page, target: Locator) {
  await page.mouse.move(1, 1)
  await target.scrollIntoViewIfNeeded()
  const before = await target.evaluate((el) => {
    const style = getComputedStyle(el)
    return {
      duration: style.transitionDuration,
      props: style.transitionProperty,
      shadow: style.boxShadow,
      box: el.getBoundingClientRect().toJSON(),
    }
  })
  // Sample event timestamps and rAF callbacks entirely in the browser. The
  // event listeners are installed before the pointer moves over the control.
  await target.evaluate((el) => {
    const frames: number[] = [],
      events: { type: string; prop: string; ms: number }[] = []
    function record(e: Event) {
      const transition = e as TransitionEvent
      if (e.target === el)
        events.push({
          type: e.type,
          prop: transition.propertyName,
          ms: Math.round(transition.elapsedTime * 1000),
        })
    }
    for (const kind of ['transitionrun', 'transitionstart', 'transitionend', 'transitioncancel'])
      el.addEventListener(kind, record)
    let start: number | undefined
    function tick(t: number) {
      if (start === undefined && el.matches(':hover')) start = t
      if (start !== undefined) {
        frames.push(t)
        if (t - start >= 300) {
          el.setAttribute('data-probe', JSON.stringify({ frames, events }))
          return
        }
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  await target.hover()
  await expect(target).toHaveAttribute('data-probe', /.+/)
  const { frames, events } = JSON.parse((await target.getAttribute('data-probe'))!) as {
    frames: number[]
    events: { type: string; prop: string; ms: number }[]
  }
  const after = await target.evaluate((el) => ({
    shadow: getComputedStyle(el).boxShadow,
    box: el.getBoundingClientRect().toJSON(),
  }))
  expect(after.box).toEqual(before.box)
  expect(after.shadow).not.toEqual(before.shadow)
  const report = {
    duration: before.duration,
    properties: before.props,
    events,
    frameIntervalsMs: stats(frames.slice(1).map((t, i) => t - frames[i])),
  }
  await test
    .info()
    .attach('button-hover', { body: JSON.stringify(report), contentType: 'application/json' })
  console.log('hover', test.info().title, JSON.stringify(report))
  return report
}
for (const preference of ['no-preference', 'reduce'] as const) {
  test('hover transition: ' + preference, async ({ page, browser }) => {
    await page.emulateMedia({ reducedMotion: preference })
    await ready(page)
    const target = page.getByRole('button', { name: 'Create deck', exact: true })
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(
      preference === 'reduce',
    )
    console.log('browser', browser.browserType().name(), browser.version())
    const probe = await hoverProbe(page, target)
    if (preference === 'reduce') {
      expect(probe.events).toEqual([])
      expect(probe.duration.split(',').every((d) => parseFloat(d) === 0)).toBe(true)
    } else {
      expect(probe.events).toContainEqual({ type: 'transitionend', prop: 'box-shadow', ms: 140 })
    }
  })
}

test('resize, open a modal during hover, then switch app sections', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await ready(page)
  const target = page.getByRole('button', { name: 'Create deck', exact: true })
  const dialog = page.getByRole('dialog')
  await page.mouse.move(1, 1)
  await page.setViewportSize({ width: 390, height: 844 })
  await target.evaluate((el: HTMLButtonElement) => {
    el.addEventListener('transitionstart', function onStart(e) {
      if (e.propertyName !== 'box-shadow') return
      el.removeEventListener('transitionstart', onStart)
      // Execute the control in the callback itself. Sleeping for a fixed
      // number of milliseconds can miss a short transition on a busy runner.
      el.dataset.motionAtClick = el
        .getAnimations()
        .map((a) => a.playState)
        .join(',')
      el.click()
    })
  })
  await target.hover()
  await expect(dialog).toBeVisible()
  await expect(page.locator('[data-motion-at-click]')).toHaveAttribute('data-motion-at-click', /running/)
  await dialog.getByLabel('Deck name').fill('Motion draft')
  for (const [width, height] of [
    [390, 844],
    [760, 830],
    [768, 1024],
    [1440, 960],
    [360, 800],
  ]) {
    await page.setViewportSize({ width, height })
    await expect(dialog.getByLabel('Deck name')).toHaveValue('Motion draft')
    const bounds = await dialog.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return {
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
        horizontalOverflow: el.scrollWidth - el.clientWidth,
        bodyOverflow: document.documentElement.scrollWidth - window.innerWidth,
      }
    })
    expect(bounds.left).toBeGreaterThanOrEqual(0)
    expect(bounds.top).toBeGreaterThanOrEqual(0)
    expect(bounds.right).toBeLessThanOrEqual(width)
    expect(bounds.bottom).toBeLessThanOrEqual(height)
    expect(bounds.horizontalOverflow).toBeLessThanOrEqual(1)
    expect(bounds.bodyOverflow).toBeLessThanOrEqual(1)
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('Motion draft')).toHaveCount(0)
  // Exercise back-to-back route changes before lazy pages can all finish.
  for (const name of ['Progress', 'Study', 'Decks', 'Study', 'Progress']) {
    await page.getByRole('navigation').getByRole('link', { name, exact: true }).click()
  }
  await expect(page.getByRole('heading', { name: 'Your week', exact: true })).toBeVisible()
  await expect(page.locator('.progress-dashboard')).toBeVisible()
  await expect(page.getByRole('navigation').locator('[aria-current=page]')).toHaveText('Progress')
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(errors).toEqual([])
})

async function createMotionSession(page: Page) {
  // Use a fresh, in-memory deck instead of consuming another demo suite's
  // starter queue. Setup goes through the real local API as the demo user.
  await ready(page)
  const id = await page.evaluate(async () => {
    async function post(path: string, body: object) {
      const res = await fetch('/v1' + path, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer dev',
          'X-Device-Session-Id': sessionStorage.getItem('flash-go.device')!,
        },
        body: JSON.stringify(body),
      })
      if (!res.ok) throw Error('Local motion setup failed: ' + path + ' ' + res.status)
      return res.json()
    }
    const deck = await post('/decks', {
      name: 'Motion test ' + crypto.randomUUID().slice(0, 8),
      defaultNoteTypeId: 'basic',
      fsrsPresetId: 'everyday',
    })
    for (const front of ['leaf', 'root', 'flower', 'seed']) {
      await post('/notes', {
        deckId: deck.deckId,
        noteTypeId: 'basic',
        fields: { front, back: 'A ' + front },
      })
    }
    return deck.deckId as string
  })
  await page.goto('/decks/' + id)
  const [r] = await Promise.all([
    page.waitForResponse(
      (res) => res.url().endsWith('/v1/study/sessions') && res.request().method() === 'POST',
    ),
    page.getByRole('button', { name: 'Start review', exact: true }).click(),
  ])
  expect(r.ok()).toBe(true)
  const cards = (await r.json()).cards as { cardId: string }[]
  expect(cards).toHaveLength(4)
  await expect(page.locator('.review .face')).toBeVisible()
  await page.mouse.move(1, 1)
  await page.evaluate(() => document.fonts.ready)
  return cards
}

test('repeat flips, duplicate grade and queued review while the first save waits', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await recordEntrances(page)
  const cards = await createMotionSession(page)
  const copy = page.locator('.review-copy')
  await expect(copy).toHaveAttribute('data-entrance', 'fg-drop')
  const answer = page.getByRole('button', { name: 'Show answer', exact: true })
  const ratings = page.locator('.ratings button')
  const initial = await page.locator('.review h1').innerText()
  const samples = await page.evaluate(async () => {
    // Measure JS key dispatch → first rAF callback at which the target DOM
    // state exists. This is not the physical input-to-display latency.
    const samples: { ms: number; animated: number }[] = []
    for (let i = 0; i < 20; i++) {
      const before = performance.now()
      const expected = i % 2 === 0 ? '.ratings button.good' : '.controls .btn.ink'
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }),
      )
      await new Promise<void>((resolve, reject) => {
        function check() {
          if (document.querySelector(expected)) {
            samples.push({
              ms: performance.now() - before,
              animated: document.querySelector('.review')!.getAnimations({ subtree: true }).length,
            })
            resolve()
          } else if (performance.now() - before > 2000) reject(Error('Review did not flip at step ' + i))
          else requestAnimationFrame(check)
        }
        requestAnimationFrame(check)
      })
    }
    return samples
  })
  const report = {
    nextFrameMs: stats(samples.map((s) => s.ms)),
    animatedFaces: samples.filter((s) => s.animated > 0).length,
  }
  console.log('review', JSON.stringify(report))
  await test.info().attach('review-timing', {
    body: JSON.stringify({ samples, ...report }),
    contentType: 'application/json',
  })
  await expect(answer).toBeVisible()
  await expect(page.locator('.review h1')).toHaveText(initial)
  await expect(page.getByText('0 of 4 reviewed')).toBeVisible()
  // Changing the system preference mid-session must suppress all card
  // motion immediately without resetting the cursor or blocking Space.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.keyboard.press('Space')
  await expect(copy).toHaveCSS('animation-name', 'none')
  await expect(page.locator('.ratings')).toHaveCSS('animation-name', 'none')
  await page.keyboard.press('Space')
  await expect(answer).toBeVisible()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const submissions: { cardId: string; reviewEventId: string }[] = []
  let release!: () => void
  const blocked = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/v1/study/sessions/*/reviews', async (route) => {
    submissions.push(route.request().postDataJSON())
    if (submissions.length === 1) await blocked
    await route.continue()
  })
  try {
    await page.keyboard.press('Space')
    await expect(ratings).toHaveCount(4)
    await expect(copy).toHaveAttribute('data-entrance', 'fg-reveal')
    await expect(copy).toHaveCSS('animation-duration', '0.25s')
    const frame = await copy.evaluate((el) => {
      const anim = el
        .getAnimations()
        .find((a) => 'animationName' in a && a.animationName === 'fg-reveal')
      if (!anim || !anim.effect || !('getKeyframes' in anim.effect)) return null
      return (anim.effect as KeyframeEffect).getKeyframes()[0]
    })
    expect(frame).toMatchObject({
      opacity: '0.12',
      translate: '0px 18px',
    })
    expect(frame && 'clipPath' in frame ? String(frame.clipPath) : '').toContain('22%')
    await expect(page.locator('.ratings')).toHaveAttribute('data-entrance', 'fg-arrive')
    // Two synthetic keydowns in a single event-loop turn exercise the
    // in-flight duplicate guard before React can commit the new card.
    await page.evaluate(() => {
      for (let i = 0; i < 2; i++)
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: '4', code: 'Digit4', bubbles: true, cancelable: true }),
        )
    })
    await page.keyboard.press('4')
    await expect(page.getByText('1 of 4 reviewed')).toBeVisible()
    await expect(answer).toBeVisible()
    await expect(page.locator('.review h1')).not.toHaveText(initial)
    await expect.poll(() => submissions.length).toBe(1)
    await page.setViewportSize({ width: 390, height: 844 })
    await answer.click()
    await expect(ratings).toHaveCount(4)
    await page.locator('.ratings button.easy').click()
    await expect(page.getByText('2 of 4 reviewed')).toBeVisible()
    expect(submissions).toHaveLength(1)
  } finally {
    release()
  }
  await expect.poll(() => submissions.length).toBe(2)
  await expect(answer).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 960 })
  for (let i = 2; i < 4; i++) {
    await answer.click()
    await page.locator('.ratings button.easy').click()
  }
  await expect(page.getByText('How you rated the cards')).toBeVisible()
  expect(submissions.map((e) => e.cardId)).toEqual(cards.map((c) => c.cardId))
  expect(new Set(submissions.map((e) => e.reviewEventId)).size).toBe(4)
  expect(errors).toEqual([])
})

for (const preference of ['no-preference', 'reduce'] as const) {
  test('keyboard sorting without saving the draft: ' + preference, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: preference })
    await page.goto('/note-types/basic', { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Manage fields' }).click()
    const modal = page.getByRole('dialog')
    const fields = modal.getByLabel('Field name')
    await expect(fields.first()).toHaveValue('Front')
    await modal.evaluate((el) => {
      el.addEventListener('transitionrun', (e) => {
        if (
          (e.target as Element).matches('.sort-item') &&
          (e as TransitionEvent).propertyName === 'transform'
        )
          el.dataset.moved = 'yes'
      })
    })
    const handle = modal.getByRole('button', { name: 'Drag to reorder' }).first()
    await handle.focus()
    await page.keyboard.press('Space')
    await expect(handle).toHaveAttribute('aria-pressed', 'true')
    // The keyboard sensor attaches its move listener in a following task.
    // Use the drag announcements, not a transform animation, to wait for
    // focus/coordinates to settle; reduced motion suppresses transitions.
    const live = modal.locator('[id^="DndLiveRegion-"]')
    await expect(live).toContainText('moved over droppable area front.')
    await page.keyboard.press('ArrowDown')
    await expect(live).toContainText('moved over droppable area back.')
    if (preference === 'no-preference') await expect(modal).toHaveAttribute('data-moved', 'yes')
    await page.keyboard.press('Space')
    await expect(fields.first()).toHaveValue('Back')
    await expect(fields.nth(1)).toHaveValue('Front')
    if (preference === 'reduce') {
      expect(await modal.getAttribute('data-moved')).toBeNull()
      expect(
        await modal
          .locator('.sort-item')
          .evaluateAll((rows) => rows.every((el) => getComputedStyle(el).transitionDuration === '0s')),
      ).toBe(true)
    }
    await modal.getByRole('button', { name: 'Close' }).click()
    await page.getByRole('button', { name: 'Manage fields' }).click()
    await expect(fields.first()).toHaveValue('Front')
  })
}
