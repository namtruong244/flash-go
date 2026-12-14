import { Link } from 'react-router-dom'
import { ArrowRight, ChartColumn, ChevronRight } from 'lucide-react'
import type { Rating } from '../../api/models'
import { art, Head } from '../../design-system'
import { elapsed } from './StudyDashboard'
export type Summary = {
  totalCards: number
  reviewedCount: number
  deckName: string
  studyTimeMs: number
  ratingCounts: Record<Rating, number>
  againCardIds?: string[]
}
const grades = ['again', 'hard', 'good', 'easy'] as const
export function SessionComplete({ summary: s }: { summary: Summary }) {
  const revisit = s.againCardIds?.length ?? s.ratingCounts.again
  return (
    <div className="session-report">
      <Head
        label={'Session complete   /   ' + s.deckName}
        title={s.totalCards === 1 ? 'That’s 1 card.' : 'That’s all ' + s.totalCards + ' cards.'}
      >
        <Link to="/" className="btn ink" aria-label="Back to Study →">
          Back to Study <ArrowRight size={20} />
        </Link>
      </Head>
      <section className="paper session-sheet">
        <img alt="" src={art(11)} />
        <div className="session-data">
          <span className="eyebrow">Your session</span>
          <dl className="session-stats">
            <div>
              <dt>Cards reviewed</dt>
              <dd>{s.totalCards}</dd>
            </div>
            <div>
              <dt>Study time</dt>
              <dd>{elapsed(s.studyTimeMs)}</dd>
            </div>
            <div>
              <dt>Recalled / attempts</dt>
              <dd>
                {s.reviewedCount - s.ratingCounts.again} / {s.reviewedCount}
              </dd>
            </div>
          </dl>
          <h2 className="compact-heading">How you rated the cards</h2>
          <div className="session-bar" aria-hidden="true">
            {grades.map(
              (r) =>
                s.ratingCounts[r] > 0 && (
                  <span key={r} data-grade={r} style={{ flexGrow: s.ratingCounts[r] }} />
                ),
            )}
          </div>
          <ul className="session-legend">
            {grades.map((r) => (
              <li key={r}>
                <i data-grade={r} />
                {r} {s.ratingCounts[r]}
              </li>
            ))}
          </ul>
          <Link className="session-revisit row spread" to="/progress/difficult">
            <div>
              <strong>
                {revisit} {revisit === 1 ? 'card' : 'cards'} to revisit
              </strong>
              <small>See the words you rated Again.</small>
            </div>
            <ChevronRight size={20} />
          </Link>
          <Link className="btn ink" to="/progress">
            View progress <ChartColumn size={20} />
          </Link>
        </div>
      </section>
    </div>
  )
}
