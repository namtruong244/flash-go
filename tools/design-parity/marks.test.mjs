import assert from 'node:assert/strict'
import test from 'node:test'
import { marks } from './marks.mjs'

test('rating intervals use 15 equally spaced dots and exactly one selected day', () => {
  for (const days of [0, 2, 5, 14]) {
    const dots = marks('field-review-interval.js', 290, 10, { days })
    assert.equal(dots.length, 15)
    assert.deepEqual(
      dots.filter((d) => d.width === 10).map((d) => [d.x, d.y, d.fill]),
      [[20 * days, 0, '#CDE990']],
    )
  }
})

test('script geometry for time ruler, guides, word tiles and waveforms', () => {
  const ruler = marks('field-intervals.js', 342, 16)
  assert.equal(ruler.length, 69)
  assert.equal(ruler.filter((r) => r.height === 16).length, 18)
  assert.equal(ruler.at(-1).x, 340)
  assert.deepEqual(
    marks('fold-guide.js', 1, 23).map((r) => r.y),
    [0, 11, 22],
  )
  assert.equal(marks('kanji-forks.js', 786, 42).length, 12)
  assert.equal(marks('kanji-practice.js', 509, 159).length, 90)
  const large = marks('english-pronunciation.js', 525, 110)
  assert.equal(large.length, 105)
  assert(large.every((r) => r.y >= 0 && r.height <= 110))
  assert.equal(marks('english-pronunciation.js', 240, 40).length, 60)
  assert.throws(() => marks('custom.js', 1, 1), /Unsupported/)
})
