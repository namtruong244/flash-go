import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type ButtonHTMLAttributes,
  type ComponentType,
} from 'react'
import { X, ArrowRight, Check, RefreshCw, LoaderCircle } from 'lucide-react'
import { Link } from 'react-router-dom'
import { mediaUrl } from '../api/client'
import type { Deck } from '../api/models'
import './pending.css'

type ToastFn = (text: string, undo?: () => void, label?: string) => void
const Toast = createContext<ToastFn>(() => {})
export const useToast = () => useContext(Toast)
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, set] = useState<{ text: string; undo?: () => void; label?: string }>()
  const toast = useCallback<ToastFn>((text, undo, label) => set({ text, undo, label }), [])
  useEffect(() => {
    if (msg) {
      const t = setTimeout(() => set(undefined), msg.undo ? 10000 : 5000)
      return () => clearTimeout(t)
    }
  }, [msg])
  return (
    <Toast.Provider value={toast}>
      {children}
      {msg && (
        <div role="status" className="toast">
          <Check />
          {msg.text}
          {msg.undo && (
            <button
              onClick={() => {
                msg.undo?.()
                set(undefined)
              }}
            >
              {msg.label || 'Undo'}
            </button>
          )}
          <button aria-label="Dismiss" onClick={() => set(undefined)}>
            <X />
          </button>
        </div>
      )}
    </Toast.Provider>
  )
}
export function useAction() {
  const [active, setActive] = useState<string | null>(null),
    [error, setError] = useState('')
  const pending = useRef(false)
  const run = useCallback(async (job: () => Promise<unknown>, operation = '') => {
    if (pending.current) return
    pending.current = true
    setActive(operation)
    setError('')
    try {
      await job()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Please try again.')
    } finally {
      pending.current = false
      setActive(null)
    }
  }, [])
  return { busy: active !== null, active, error, run, setError }
}
export function Problem({ error, retry }: { error?: unknown; retry?: () => unknown }) {
  return error ? (
    <div role="alert" className="error">
      {error instanceof Error ? error.message : String(error)}{' '}
      {retry && (
        <button type="button" onClick={retry}>
          <RefreshCw size={16} /> Try again
        </button>
      )}
    </div>
  ) : null
}
export function Loading() {
  return (
    <p className="muted loading" role="status">
      Loading…
    </p>
  )
}
export function Btn({
  children,
  icon: Icon = ArrowRight,
  tone = 'ink',
  className = '',
  pending = false,
  disabled,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: ComponentType<{ size: number }> | null
  pending?: boolean
  tone?: 'ink' | 'plain' | 'danger' | 'lime'
}) {
  return (
    <button
      type="button"
      className={'btn ' + tone + ' ' + className}
      aria-busy={pending || undefined}
      disabled={pending || disabled}
      {...props}
    >
      {children}
      {pending ? (
        <LoaderCircle className="action-spinner" size={20} aria-hidden="true" />
      ) : (
        Icon && <Icon size={20} />
      )}
    </button>
  )
}
export function Logo() {
  return (
    <Link to="/" className="brand" aria-label="Flash Go home">
      <span>
        <img
          src={import.meta.env.BASE_URL + 'icons/flash-go-brand-126.png'}
          alt=""
          width={42}
          height={42}
        />
      </span>
      Flash Go
    </Link>
  )
}
export function Head({
  label,
  title,
  children,
}: {
  label: ReactNode
  title: ReactNode
  children?: ReactNode
}) {
  return (
    <header className="page-head">
      <div>
        <div className="eyebrow">{label}</div>
        <h1>{title}</h1>
      </div>
      <div className="row wrap">{children}</div>
    </header>
  )
}
export function FolderCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="folder">
      <span className="eyebrow">{title}</span>
      <div className="paper pad">{children}</div>
    </div>
  )
}
export function Modal({
  title,
  onClose,
  children,
  wide = false,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  // Close while the dialog is still connected so native focus restoration
  // can return keyboard users to the control that opened it.
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      className={'paper modal stack ' + (wide ? 'wide' : '')}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <div className="row spread">
        <h2 id={id}>{title}</h2>
        <button type="button" aria-label="Close" className="circle" onClick={onClose}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  )
}
export function Label({
  label,
  children,
  decoration,
}: {
  label: string
  children: ReactNode
  decoration?: ReactNode
}) {
  return (
    <label className="field">
      <span className="eyebrow">
        {decoration}
        {label}
      </span>
      {children}
    </label>
  )
}
export function Toggle({
  label,
  value,
  onChange,
}: {
  label: string
  value: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <label className="toggle">
      <span>{label}</span>
      <input
        type="checkbox"
        role="switch"
        checked={value}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  )
}
export const art = (n: number) => '/assets/generated-' + n + '.jpg'
export const cover = (d: Deck) =>
  mediaUrl(d.coverUrl) ||
  art(
    /japan|kanji/i.test(d.name)
      ? 12
      : /english in motion/i.test(d.name)
        ? 1
        : 8 + ([...d.name].reduce((a, b) => a + b.charCodeAt(0), 0) % 13),
  )
export function Steps({ value, total }: { value: number; total: number }) {
  return (
    <div
      className="segments"
      role="progressbar"
      aria-label="Session progress"
      aria-valuemin={0}
      aria-valuemax={Math.max(1, total)}
      aria-valuenow={value}
      aria-valuetext={value + ' of ' + total}
    >
      {Array.from({ length: Math.min(40, total) }, (_, i) => (
        <i key={i} className={i / Math.min(40, total) < value / total ? 'filled' : ''} />
      ))}
    </div>
  )
}
export function Chart({ data }: { data: { label: string; count: number }[] }) {
  const max = Math.max(1, ...data.map((d) => d.count))
  return (
    <div className="chart">
      {data.map(({ label, count }, i) => (
        <div key={i} title={label + ': ' + count}>
          {data.length <= 14 && <strong>{count}</strong>}
          <i style={{ height: Math.max(count ? 4 : 1, (110 * count) / max) }} />
          {(data.length <= 14 || i % Math.ceil(data.length / 8) === 0) && <small>{label}</small>}
        </div>
      ))}
    </div>
  )
}
