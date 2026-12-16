import { lazy, Suspense, useEffect, useState } from 'react'
import { NavLink, Link, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { useIsFetching } from '@tanstack/react-query'
import { Settings2, Cloud, CloudOff, RefreshCw } from 'lucide-react'
import { Logo, Loading, Problem } from '../design-system'
import { ProfileMenu } from '../features/settings/ProfileMenu'
import { StudyDashboard } from '../features/study/StudyDashboard'
import { DeckLibraryPage } from '../features/decks/DeckLibraryPage'
import { DeckDetailPage } from '../features/decks/DeckDetailPage'
import { local, useUser } from './AuthProvider'
import { discardConflictingReview, useOutbox, retryReviews } from '../lib/reviewQueue'
import { useReminder } from '../lib/reminder'
import '../design-system/motion.css'

const AnkiEditor =
  import.meta.env.DEV && local ? lazy(() => import('../features/anki/AnkiEditor')) : null
const ReviewRunner = lazy(() => import('../features/study/ReviewRunner'))
const Notes = lazy(() => import('../features/notes/NoteBrowserPage'))
const NoteTypes = lazy(() => import('../features/notes/NoteTypesPage'))
const Editor = lazy(() => import('../features/notes/NoteEditorPage'))
const Studio = lazy(() => import('../features/studio/CardLayoutStudio'))
const Progress = lazy(() => import('../features/progress/Progress'))
const Settings = lazy(() => import('../features/settings/Settings'))
export function AppShell() {
  const path = useLocation(),
    fetching = useIsFetching(),
    user = useUser(),
    queue = useOutbox(user.userId)
  useReminder(user)
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const sync = () => {
      setOnline(navigator.onLine)
      if (navigator.onLine) retryReviews(user.userId)
    }
    window.addEventListener('online', sync)
    window.addEventListener('offline', sync)
    sync()
    return () => {
      window.removeEventListener('online', sync)
      window.removeEventListener('offline', sync)
    }
  }, [user.userId])
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [path.pathname])
  const status = !online
    ? 'Offline'
    : queue.error
      ? 'Not synced'
      : fetching || queue.count
        ? 'Syncing'
        : 'Synced'
  return (
    <>
      <header className="nav">
        <Logo />
        <nav aria-label="Primary">
          <NavLink className={path.pathname.startsWith('/review') ? 'active' : ''} to="/">
            Study
          </NavLink>
          <NavLink className={/^\/(notes|note-types)/.test(path.pathname) ? 'active' : ''} to="/decks">
            Decks
          </NavLink>
          <NavLink to="/progress">Progress</NavLink>
          {AnkiEditor && <NavLink to="/anki">Anki</NavLink>}
        </nav>
        <div className="row nav-tools">
          <span
            className="muted"
            title={
              status === 'Synced'
                ? 'Last synced · ' + new Date(user.lastSyncedAt).toLocaleString()
                : status
            }
            role="status"
            aria-label={status}
          >
            {status === 'Synced' ? (
              <Cloud />
            ) : status === 'Syncing' ? (
              <RefreshCw size={18} />
            ) : (
              <CloudOff />
            )}
          </span>
          <Link aria-label="Settings" to="/settings/study">
            <Settings2 size={20} />
          </Link>
          <ProfileMenu />
        </div>
      </header>
      <main id="app-content">
        {queue.conflict ? (
          <div role="alert" className="error">
            This rating was rejected because the session changed. Your other pending reviews are kept.
            <button
              type="button"
              onClick={() => {
                if (discardConflictingReview(user.userId)) window.location.reload()
              }}
            >
              Discard conflicting rating and reload
            </button>
          </div>
        ) : queue.error ? (
          <Problem
            error={queue.error + ' ' + queue.count + ' ratings pending.'}
            retry={() => retryReviews(user.userId)}
          />
        ) : null}
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/" element={<StudyDashboard />} />
            <Route path="/review/:id" element={<ReviewRunner key={path.pathname} />} />
            {AnkiEditor && <Route path="/anki" element={<AnkiEditor />} />}
            <Route path="/decks" element={<DeckLibraryPage />} />
            <Route path="/decks/:id" element={<DeckDetailPage key={path.pathname} />} />
            <Route path="/notes" element={<Notes />} />
            <Route path="/notes/:id" element={<Editor key={path.pathname + path.search} />} />
            <Route path="/note-types" element={<NoteTypes />} />
            <Route path="/note-types/:id" element={<Studio />} />
            <Route path="/progress/:section?" element={<Progress key={path.pathname} />} />
            <Route path="/settings/:section?" element={<Settings key={path.pathname} />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </main>
    </>
  )
}
