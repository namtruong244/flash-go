import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { LogOut, UserRound, Keyboard, Settings2 } from 'lucide-react'
import { useUser, signOut } from '../../app/AuthProvider'
import { mediaUrl } from '../../api/client'

export function ProfileMenu() {
  const user = useUser(),
    [open, set] = useState(false),
    ref = useRef<HTMLDivElement>(null),
    path = useLocation()
  useEffect(() => set(false), [path])
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) set(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') set(false)
    }
    if (open) {
      document.addEventListener('pointerdown', away)
      document.addEventListener('keydown', esc)
    }
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  return (
    <div className="profile" ref={ref}>
      <button
        className="avatar"
        aria-label="Profile menu"
        aria-expanded={open}
        onClick={() => set(!open)}
      >
        {user.avatarUrl ? (
          <img alt="" src={mediaUrl(user.avatarUrl)} />
        ) : (
          user.displayName?.[0]?.toUpperCase() || '?'
        )}
      </button>
      {open && (
        <div className="paper popover stack">
          <div>
            <strong>{user.displayName}</strong>
            <small>{user.email}</small>
          </div>
          <hr />
          <Link to="/settings/account">
            <UserRound />
            Account
          </Link>
          <Link to="/settings/study">
            <Settings2 />
            Study preferences
          </Link>
          <Link to="/settings/shortcuts">
            <Keyboard />
            Keyboard shortcuts
          </Link>
          <hr />
          <button onClick={() => signOut()}>
            <LogOut />
            Sign out
          </button>
        </div>
      )}
    </div>
  )
}
