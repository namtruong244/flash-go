import { reminderDate } from '../../src/lib/reminder'
import { it, expect, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { spellingDiff } from '../../src/lib/spellingDiff'
import { outbox } from '../../src/lib/reviewQueue'
import { upload } from '../../src/lib/upload'
import { renderSafe, safeCss } from '../../src/features/studio/TemplatePreview'
import { validate } from '../../src/features/studio/TemplateCodePage'
import { ImageOcclusionCardView } from '../../src/features/study/cards/ImageOcclusionCardView'
import { ClozeCardView } from '../../src/features/study/cards/ClozeCardView'
import { TypeAnswerCardView } from '../../src/features/study/cards/TypeAnswerCardView'
import { KanjiBuilderCardView } from '../../src/features/study/cards/KanjiBuilderCardView'
import type { Card, Template, Field } from '../../src/api/models'
afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
})
it('aligns a missing duplicate letter without marking the suffix wrong', () => {
  const diff = spellingDiff('fluter', 'flutter')
  expect(diff[4]).toEqual({ kind: 'missing', actual: '', expected: 't' })
  expect(diff.filter((e) => e.kind === 'correct')).toHaveLength(6)
})
it.each([
  ['teh', 'the'],
  ['Bird', 'bird'],
  ['a', ''],
  ['', '赤'],
  ['🌸字', '字文'],
])('retains each Unicode character in %s vs %s', (actual, expected) => {
  const edits = spellingDiff(actual, expected)
  expect(edits.map((e) => e.actual).join('')).toBe(actual)
  expect(edits.map((e) => e.expected).join('')).toBe(expected)
  expect(edits.some((e) => e.kind !== 'correct')).toBe(true)
})
it('normalizes decomposed and composed characters before comparing', () => {
  expect(spellingDiff('E\u0301', 'É')).toEqual([{ actual: 'É', expected: 'É', kind: 'correct' }])
})
it('does not submit typed text during composition', () => {
  const card = { fields: { front: 'move quickly', back: 'flutter' } } as unknown as Card,
    check = vi.fn()
  const ui = render(<TypeAnswerCardView card={card} answer={false} check={check} />)
  const input = screen.getByLabelText('Your answer')
  fireEvent.change(input, { target: { value: 'fluter' } })
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  expect(check).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(check).toHaveBeenCalledOnce()
  ui.rerender(<TypeAnswerCardView card={card} answer={true} check={check} />)
  expect(ui.container.querySelectorAll('.missing')[1].textContent).toBe('t')
})
it('shows the spelling hint only alongside the checked answer', () => {
  const hint = 'Use a double t.'
  const card = { fields: { front: 'What did you hear?', back: 'flutter', hint } } as unknown as Card
  const view = (answer: boolean) => <TypeAnswerCardView card={card} answer={answer} check={vi.fn()} />
  const ui = render(view(false))
  expect(screen.queryByText(hint)).toBeNull()
  ui.rerender(view(true))
  expect(screen.getByText(hint)).toBeTruthy()
  ui.rerender(view(false))
  expect(screen.queryByText(hint)).toBeNull()
})
it('uses the chosen occurrence, hint and keyboard distractor explanation for a cloze', () => {
  const check = vi.fn(),
    card = {
      fields: { back: 'To move from one place to another.' },
      clozePayload: {
        passage: 'go go!',
        gapIndex: 2,
        gaps: [
          {
            gapIndex: 2,
            answer: 'go',
            start: 3,
            end: 5,
            hint: 'Move',
            choices: [{ text: 'stay', rationale: 'Opposite motion.' }],
          },
        ],
      },
    } as unknown as Card
  const ui = render(<ClozeCardView card={card} answer={false} check={check} />)
  expect(screen.getByRole('heading').textContent).toMatch(/^go /)
  fireEvent.click(screen.getByText('Show hint'))
  expect(screen.getByText('Move')).toBeTruthy()
  fireEvent.keyDown(window, { key: '2' })
  expect(check).toHaveBeenCalledOnce()
  ui.rerender(<ClozeCardView card={card} answer={true} check={check} />)
  expect(screen.getByText('Opposite motion.')).toBeTruthy()
  expect(screen.getByText('To move from one place to another.')).toBeTruthy()
})
it('does not expose occluded label text before reveal', () => {
  const labels = ['Branch', 'Wing'].map((text, i) => ({
    labelIndex: i + 1,
    text,
    badgeX: 0.2,
    badgeY: 0.2,
    anchorX: 0.3,
    anchorY: 0.3,
  }))
  const card = {
    occlusionPayload: { imageUrl: 'https://example.org/image.jpg', labelIndex: 2, labels },
  } as unknown as Card
  const ui = render(<ImageOcclusionCardView card={card} answer={false} />)
  expect(ui.container.textContent).not.toContain('Wing')
  expect(ui.container.textContent).toContain('Branch')
  expect(ui.container.querySelectorAll('line')).toHaveLength(2)
  ui.rerender(<ImageOcclusionCardView card={card} answer />)
  expect(ui.container.textContent).toContain('Wing')
})
it('keeps the other callouts masked on reveal and return when Hide other labels is on', () => {
  const labels = ['beak', 'wing', 'tail'].map((text, i) => ({
    labelIndex: i + 1,
    text,
    badgeX: 0.2,
    badgeY: 0.2,
    anchorX: 0.3,
    anchorY: 0.3,
  }))
  const card = {
    occlusionPayload: {
      imageUrl: 'https://example.org/image.jpg',
      labelIndex: 2,
      hideOtherLabels: true,
      labels,
    },
  } as unknown as Card
  const view = (answer: boolean) => <ImageOcclusionCardView card={card} answer={answer} />
  const ui = render(view(false))
  const badges = () =>
    Array.from(ui.container.querySelectorAll('.pins b:not(.anchor)'), (b) => b.textContent)
  expect(badges()).toEqual(['01 ?', '02 ?', '03 ?'])
  expect(ui.container.querySelector('.masked')?.textContent).toBe('02 ?')
  ui.rerender(view(true))
  expect(badges()).toEqual(['01 ?', 'wing', '03 ?'])
  ui.rerender(view(false))
  expect(badges()).toEqual(['01 ?', '02 ?', '03 ?'])
})
it('uses tile indexes, not character equality; undo and reset restore the tray', () => {
  const card = {
    fields: { back: 'bicycle' },
    kanjiPayload: {
      targetWord: '自転車',
      targetGlosses: [{ kanji: '自', gloss: 'self' }],
      distractors: [{ kanji: '目', gloss: 'eye' }],
    },
  } as unknown as Card
  const ui = render(<KanjiBuilderCardView card={card} answer={false} />)
  const pick = (key: string) => fireEvent.keyDown(window, { key })
  pick('4')
  pick('4')
  pick('2')
  const slots = ui.container.querySelector('.slots')!
  expect(slots.textContent?.trim()).toBe('目転')
  fireEvent.click(screen.getByText('Undo tile'))
  expect(slots.textContent?.trim()).toBe('目')
  fireEvent.click(screen.getByText('Reset'))
  expect(slots.textContent?.trim()).toBe('')
  pick('4')
  pick('2')
  pick('3')
  ui.rerender(<KanjiBuilderCardView card={card} answer />)
  expect(screen.getByText('目 eye → 自 self')).toBeTruthy()
})
it('keeps Mustache sections and strips active template content and URLs', () => {
  const s =
    '{{#Memory cue}}<aside onclick="x()">{{Memory cue}}</aside>{{/Memory cue}}<script>alert(1)</script><img src="https://example.com"><svg onload="x()"></svg>'
  expect(renderSafe(s, { 'Memory cue': '<b>wing</b>' })).toBe('<aside>&lt;b&gt;wing&lt;/b&gt;</aside>')
  expect(renderSafe(s, {})).toBe('')
  expect(safeCss('.cue {color:#182f29;}')).toBe('.cue {color:#182f29;}')
  for (const css of [
    '@import "a";',
    ':host {display:none}',
    '.cue {background:url(http://example.com);}',
    '.cue {position:fixed}',
  ])
    expect(safeCss(css)).toBe('')
})
it('reports missing fields and malformed sections before save', () => {
  const check = (frontHtml: string) =>
    validate({ frontHtml, useCustomHtml: true } as Template, [{ name: 'Front' } as Field])
  expect(check('{{Unknown}}')).toContain('Missing field')
  expect(check('{{#Front}}')).toContain('syntax')
  expect(check('{{Front}}')).toBe('')
})
it('retains the event ID on an offline retry without leaking another user’s queue', async () => {
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(Error('offline'))
    .mockResolvedValueOnce(new Response('{"completed":true}'))
  vi.stubGlobal('fetch', fetch)
  const box = outbox('uid-1'),
    done = vi.fn()
  const review = {
    sessionId: 's1',
    cardId: 'card',
    reviewEventId: 'known-id',
    durationMs: 600,
    rating: 'good',
  } as const
  box.push(review, done)
  await box.flush()
  expect(JSON.parse(localStorage.getItem(box.eventKey(review.reviewEventId))!).event).toEqual(review)
  expect(box.snapshot()).toEqual({ count: 1, error: 'offline', conflict: '' })
  expect(outbox('uid-2').events).toEqual([])
  await box.flush()
  expect(fetch.mock.calls[0][1].body).toEqual(fetch.mock.calls[1][1].body)
  expect(done).toHaveBeenCalledOnce()
  expect(box.snapshot()).toEqual({ count: 0, error: '', conflict: '' })
})
it('migrates the legacy queue and never discards other events after a terminal conflict', async () => {
  const subject = 'legacy-conflict'
  const stale = {
    sessionId: 'older',
    cardId: 'first-card',
    reviewEventId: 'stale',
    durationMs: 10,
    rating: 'hard',
  }
  const pending = { ...stale, sessionId: 'current', cardId: 'second-card', reviewEventId: 'pending' }
  localStorage.setItem('flash-go.reviews.' + subject, JSON.stringify([stale, pending]))
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      new Response('{"code":"conflict","message":"Session changed."}', { status: 409 }),
    )
    .mockResolvedValueOnce(new Response('{"completed":true}'))
  vi.stubGlobal('fetch', fetch)
  const box = outbox(subject)
  expect(box.events).toEqual([stale, pending])
  expect(localStorage.getItem(box.key)).toBeNull()
  await box.flush()
  await box.flush()
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(box.snapshot().conflict).toBe('stale')
  expect(box.discardConflict()).toBe(true)
  expect(localStorage.getItem(box.eventKey('stale'))).toBeNull()
  expect(localStorage.getItem(box.eventKey('pending'))).not.toBeNull()
  await box.flush()
  expect(fetch.mock.calls[1][0]).toContain('/study/sessions/current/reviews')
  expect(box.snapshot()).toEqual({ count: 0, error: '', conflict: '' })
})
it('rejects incompatible uploads before asking for a signed URL', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  await expect(
    upload('image', new File(['<script>'], 'test.svg', { type: 'image/svg+xml' })),
  ).rejects.toThrow('supported')
  await expect(upload('audio', new File([], 'empty.mp3', { type: 'audio/mpeg' }))).rejects.toThrow(
    'non-empty',
  )
  await expect(
    upload('image', new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' })),
  ).rejects.toThrow('5 MB')
  expect(fetch).not.toHaveBeenCalled()
})
it('uses the learner’s timezone instead of a fixed offset for reminders', () => {
  const now = new Date('2026-12-13T17:01:00Z')
  expect(reminderDate(now, 'Asia/Ho_Chi_Minh', '00:01')).toBe('2026-12-14')
  expect(reminderDate(now, 'UTC', '00:01')).toBe('')
})
