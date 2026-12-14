import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { LogOut, UserRound, Keyboard, Settings2 } from 'lucide-react'
import { useUser, signOut } from '../../app/AuthProvider'
import './settings.css'
import { mediaUrl } from '../../api/client'

export function ProfileMenu() {
  const user = useUser(),
    [open, set] = useState(false),
    ref = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null),
    path = useLocation()
  useEffect(() => set(false), [path])
  useEffect(() => {
    const away = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) set(false)
    }
    const key = (e: KeyboardEvent) => {
      // Keep study shortcuts (including number keys) out of the popover.
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        set(false)
        trigger.current?.focus()
      } else if (
        /^[1-8br ]$/i.test(e.key) ||
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z')
      ) {
        e.stopPropagation()
      }
    }
    if (open) {
      document.addEventListener('pointerdown', away)
      document.addEventListener('focusin', away)
      document.addEventListener('keydown', key)
    }
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('focusin', away)
      document.removeEventListener('keydown', key)
    }
  }, [open])
  return (
    <div className="profile" ref={ref}>
      <button
        ref={trigger}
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
          <button onClick={() => signOut()}>
            <LogOut />
            Sign out
          </button>
        </div>
      )}
    </div>
  )
}
