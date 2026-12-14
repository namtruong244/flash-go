import { useSyncExternalStore } from 'react'
import { onlineManager } from '@tanstack/react-query'
import { useLocation } from 'react-router-dom'
import './skeleton.css'

const labels = {
  study: 'study dashboard',
  review: 'review session',
  decks: 'decks',
  deck: 'deck details',
  archive: 'archived decks',
  notes: 'notes',
  linked: 'linked cards',
  types: 'note types',
  chooser: 'note types',
  editor: 'note editor',
  studio: 'layout studio',
  progress: 'progress',
  history: 'review history',
  upcoming: 'upcoming reviews',
  difficult: 'cards to revisit',
  timeline: 'review timeline',
  settings: 'settings',
  scheduling: 'scheduling presets',
  trash: 'trash',
}
type Variant = keyof typeof labels

// Boot, lazy chunks and full-page queries share a shape, including deep links.
function routeVariant(path: string, search: string): Variant {
  const [, section, id] = path.split('/')
  switch (section) {
    case 'review':
      return 'review'
    case 'decks':
      return id ? 'deck' : 'decks'
    case 'notes': {
      if (!id) return 'notes'
      const query = new URLSearchParams(search)
      return id === 'new' && (query.has('choose') || (!query.has('deck') && !query.has('type')))
        ? 'chooser'
        : 'editor'
    }
    case 'note-types':
      return id ? 'studio' : 'types'
    case 'progress':
      return id === 'upcoming' || id === 'history' || id === 'timeline' || id === 'difficult'
        ? id
        : 'progress'
    case 'settings':
      return 'settings'
    default:
      return 'study'
  }
}

function Lines() {
  return (
    <div className="sk-lines">
      <i />
      <i />
    </div>
  )
}

function Rows({ count = 3 }: { count?: number }) {
  return (
    <div className="sk-rows">
      {Array.from({ length: count }, (_, index) => (
        <div className="sk-row" key={index}>
          <i className="sk-thumb" />
          <Lines />
          <i className="sk-end" />
        </div>
      ))}
    </div>
  )
}

function LayoutPreview() {
  return (
    <div className="sk-panel sk-pad sk-studio">
      <Lines />
      <i className="sk-table-head" />
      <div className="sk-sides">
        {[1, 2].map((n) => (
          <div className="sk-panel sk-pad" key={n}>
            <Lines />
            <i className="sk-art" />
          </div>
        ))}
      </div>
    </div>
  )
}

function Shape({ variant }: { variant: Variant }) {
  switch (variant) {
    case 'study':
    case 'deck':
    case 'review':
      return (
        <>
          <div className="sk-panel sk-hero">
            <div className="sk-pad">
              {variant === 'study' && <i className="sk-tag" />}
              <Lines />
              <i className="sk-action" />
            </div>
            <i className="sk-art" />
          </div>
          {variant === 'review' ? (
            <i className="sk-action" />
          ) : variant === 'deck' ? (
            <div className="sk-split">
              <div className="sk-panel sk-pad">
                <Lines />
                <Rows />
              </div>
              <div className="sk-panel sk-pad">
                <Lines />
                <i className="sk-art" />
              </div>
            </div>
          ) : (
            <Rows count={2} />
          )}
        </>
      )
    case 'decks':
    case 'chooser':
      return (
        <div className="sk-cards">
          {Array.from({ length: variant === 'chooser' ? 6 : 3 }, (_, index) => (
            <div key={index} className="sk-panel">
              <i className="sk-art" />
              <div className="sk-pad">
                <Lines />
                {variant === 'decks' && <i className="sk-action" />}
              </div>
            </div>
          ))}
        </div>
      )
    case 'studio':
      return <LayoutPreview />
    case 'settings':
    case 'editor':
    case 'progress':
      return (
        <>
          {variant === 'progress' && (
            <div className="sk-metrics">
              {[1, 2, 3, 4].map((n) => (
                <div className="sk-panel sk-pad" key={n}>
                  <Lines />
                </div>
              ))}
            </div>
          )}
          <div className="sk-split">
            <div className="sk-panel sk-pad">
              <Lines />
              {variant === 'progress' ? <i className="sk-art" /> : <Rows count={5} />}
            </div>
            {variant === 'editor' ? (
              <LayoutPreview />
            ) : (
              <div className="sk-panel sk-pad">
                <Lines />
                <Rows count={4} />
              </div>
            )}
          </div>
        </>
      )
    case 'timeline':
      return (
        <div className="sk-panel">
          <div className="sk-hero">
            <i className="sk-art" />
            <div className="sk-pad">
              <Lines />
            </div>
          </div>
          <div className="sk-pad">
            <Lines />
            <i className="sk-art" />
          </div>
        </div>
      )
    case 'upcoming':
      return (
        <div className="sk-panel sk-pad">
          <Lines />
          <i className="sk-art" />
          <Rows count={2} />
        </div>
      )
    case 'types':
    case 'notes':
    case 'history':
      return (
        <>
          <i className="sk-table-head" />
          <Rows count={6} />
        </>
      )
    default:
      return <Rows count={variant === 'scheduling' ? 5 : 3} />
  }
}

type LoadingProps = {
  boot?: boolean
  /** Explicit variants replace only the pending region, keeping filters and headings interactive. */
  variant?: Variant
}

export function Loading({ boot = false, variant }: LoadingProps) {
  const { pathname, search } = useLocation()
  const online = useSyncExternalStore(onlineManager.subscribe, () => onlineManager.isOnline())
  const kind = variant ?? routeVariant(pathname, search)
  const wrap = kind === 'types' || (!variant && (kind === 'notes' || kind === 'history'))
  return (
    <div className="skeleton" data-skeleton={kind}>
      <span role="status" className={online ? 'sr-only' : 'muted'}>
        {online ? 'Loading ' + labels[kind] + '…' : 'Offline. Waiting to reconnect…'}
      </span>
      <div role="group" aria-label={labels[kind]} aria-busy="true">
        <div className="sk-shape" aria-hidden="true">
          {boot && (
            <div className="sk-nav">
              <i />
              <i />
              <i />
            </div>
          )}
          {!variant && (
            <>
              <div className="sk-head">
                <Lines />
                <i className="sk-action" />
              </div>
              {(kind === 'editor' || kind === 'review') && <i className="sk-tab" />}
            </>
          )}
          <div className={wrap ? 'sk-panel sk-pad' : undefined}>
            <Shape variant={kind} />
          </div>
        </div>
      </div>
    </div>
  )
}
