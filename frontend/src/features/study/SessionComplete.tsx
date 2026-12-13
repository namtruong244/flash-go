import { Link } from 'react-router-dom'
import type { Rating } from '../../api/models'
import { Head } from '../../design-system'
import { elapsed } from './StudyDashboard'
export type Summary = {
  totalCards: number
  reviewedCount: number
  deckName: string
  studyTimeMs: number
  ratingCounts: Record<Rating, number>
  againCardIds?: string[]
}
export function SessionComplete({ summary: s }: { summary: Summary }) {
  return (
    <>
      <Head
        label={'Session complete   /   ' + s.deckName}
        title={s.totalCards === 1 ? 'That’s 1 card.' : 'That’s all ' + s.totalCards + ' cards.'}
      >
        <Link to="/" className="btn plain">
          Back to Study →
        </Link>
      </Head>
      <section className="paper pad stack">
        <span className="eyebrow">Your session</span>
        <div className="stats">
          <div>
            <h2>{s.totalCards}</h2>Cards reviewed
          </div>
          <div>
            <h2>{elapsed(s.studyTimeMs)}</h2>Study time
          </div>
          <div>
            <h2>
              {s.reviewedCount - s.ratingCounts.again} / {s.reviewedCount}
            </h2>
            Recalled / attempts
          </div>
        </div>
        <hr />
        <h3>How you rated the cards</h3>
        <div className="ratings">
          {(['again', 'hard', 'good', 'easy'] as const).map((r) => (
            <div key={r} className={r}>
              {r} <strong>{s.ratingCounts[r]}</strong>
            </div>
          ))}
        </div>
      </section>
      <div className="row spread section-title">
        <Link to="/progress/difficult">
          {s.againCardIds?.length ?? s.ratingCounts.again}{' '}
          {s.againCardIds?.length === 1 ? 'card' : 'cards'} to revisit →
        </Link>
        <Link className="btn ink" to="/progress">
          View progress →
        </Link>
      </div>
    </>
  )
}
