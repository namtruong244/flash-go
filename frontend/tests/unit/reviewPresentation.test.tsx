import { afterEach, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { Card } from '../../src/api/models'
import { BasicCardView } from '../../src/features/study/cards/BasicCardView'
import { TypeAnswerCardView } from '../../src/features/study/cards/TypeAnswerCardView'
import { SessionComplete } from '../../src/features/study/SessionComplete'

afterEach(cleanup)

const card = {
  noteTypeKind: 'basic',
  fields: { front: 'glide', back: 'Move smoothly', detail: 'A gull glided over the waves.' },
  template: { backBlocks: [{ fieldId: 'detail' }] },
  fieldDefinitions: [{ fieldId: 'detail', type: 'text', name: 'Example' }],
  media: [
    { kind: 'audio', audioMeta: { ipa: '/ɡlaɪd/' } },
    { kind: 'image', publicUrl: 'https://example.org/gull.jpg' },
  ],
} as unknown as Card

it('reveals authored examples and IPA only on the answer face and masks them again on return', () => {
  const ui = render(<BasicCardView card={card} answer={false} />)
  expect(screen.queryByText('/ɡlaɪd/')).toBeNull()
  expect(screen.queryByText('A gull glided over the waves.')).toBeNull()
  ui.rerender(<BasicCardView card={card} answer />)
  expect(screen.getByText('/ɡlaɪd/')).toBeTruthy()
  expect(screen.getByText('A gull glided over the waves.')).toBeTruthy()
  ui.rerender(<BasicCardView card={card} answer={false} />)
  expect(screen.queryByText('A gull glided over the waves.')).toBeNull()
})

it('shows a photo while typing but leaves its answer and spelling hint hidden', () => {
  const typed = { ...card, fields: { front: 'Listen', back: 'flutter', hint: 'Double t' } }
  render(<TypeAnswerCardView card={typed} answer={false} check={() => {}} />)
  expect(screen.getByRole('img').getAttribute('src')).toBe('https://example.org/gull.jpg')
  expect(screen.queryByText('flutter')).toBeNull()
  expect(screen.queryByText('Double t')).toBeNull()
})

it('sizes the summary by attempts, skips zero segments, and counts distinct cards to revisit', () => {
  render(
    <MemoryRouter>
      <SessionComplete
        summary={{
          totalCards: 2,
          reviewedCount: 4,
          deckName: 'English',
          studyTimeMs: 4200,
          ratingCounts: { again: 2, hard: 0, good: 1, easy: 1 },
          againCardIds: ['only-one'],
        }}
      />
    </MemoryRouter>,
  )
  expect(screen.getByText('2 / 4')).toBeTruthy()
  expect(screen.getByText('1 card to revisit')).toBeTruthy()
  expect(screen.getByText('hard 0')).toBeTruthy()
  const segments = document.querySelectorAll<HTMLElement>('.session-bar > span')
  expect([...segments].map((el) => el.style.flexGrow)).toEqual(['2', '1', '1'])
})
