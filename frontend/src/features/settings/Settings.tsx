import { useIsFetching } from '@tanstack/react-query'
import { useOutbox } from '../../lib/reviewQueue'
import { useEffect, createContext, useContext, useState, useRef, useId } from 'react'
import { createPortal } from 'react-dom'
import { NavLink, useParams, Link, useSearchParams } from 'react-router-dom'
import {
  CalendarDays,
  Download as DownloadIcon,
  Undo2,
  Ellipsis,
  Mail,
  RefreshCw,
  ChevronDown,
  Check,
  Keyboard,
  LogOut,
  LoaderCircle,
  Plus,
  SlidersHorizontal,
  Trash2,
  UserRound,
} from 'lucide-react'
import { mediaUrl, api, queryClient, refresh, useApi, useDecks, usePresets } from '../../api/client'
import type { Download, Preset, Schemas, User } from '../../api/models'
import {
  art,
  Btn,
  Head,
  Label,
  Loading,
  Modal,
  Problem,
  Toggle,
  useAction,
  useToast,
} from '../../design-system'
import { FilePicker, Range } from '../../design-system/controls'
import { useUser, signOut } from '../../app/AuthProvider'
import { download } from '../decks/ImportExportModals'
import { accept, upload } from '../../lib/upload'
import './settings.css'

const sections = {
  study: 'Study preferences',
  scheduling: 'FSRS scheduling',
  account: 'Account',
  shortcuts: 'Keyboard shortcuts',
  trash: 'Trash',
}
const icons = {
  study: SlidersHorizontal,
  scheduling: CalendarDays,
  account: UserRound,
  shortcuts: Keyboard,
  trash: Trash2,
}

// Place each form’s own save button in the shared page header. Explicit form
// ownership preserves native validation and Enter while the modal stays separate.
const SaveSlot = createContext<HTMLDivElement | null>(null)
function SaveChanges({ busy, pending = busy }: { busy: boolean; pending?: boolean }) {
  const slot = useContext(SaveSlot)
  return (
    slot &&
    createPortal(
      <Btn type="submit" form="settings-edit" disabled={busy} pending={pending} icon={Check}>
        Save changes
      </Btn>,
      slot,
    )
  )
}

type Item = Schemas['TrashListResponse']['items'][number] & {
  imageUrl?: string
  deckName?: string
  cardCount?: number
}
function Trash() {
  const q = useApi<{ items: Item[] }>('/trash'),
    a = useAction(),
    toast = useToast(),
    user = useUser()
  const [details, setDetails] = useState<Item>()
  return (
    <>
      <p>Deleted items stay here for 30 days. Restore a note to recover its cards and history.</p>
      <Problem error={a.error || q.error} retry={a.error ? undefined : q.refetch} />
      {q.isPending ? (
        <Loading variant="trash" />
      ) : !q.data?.items?.length ? (
        !q.error && <h3>Trash is empty.</h3>
      ) : (
        <div className="trash-list">
          {q.data.items.map((item) => (
            <div className="line" key={item.id}>
              <img
                alt=""
                src={mediaUrl(item.imageUrl) || art(item.deckName?.includes('Japanese') ? 12 : 1)}
                loading="lazy"
              />
              <div className="grow">
                <strong>{item.name || item.entityType}</strong>
                <small>
                  {item.entityType === 'deck' ? 'Deck' : item.deckName || 'Note'} &nbsp; · &nbsp;
                  {item.cardCount != null && (
                    <>
                      {item.cardCount} {item.cardCount === 1 ? 'card' : 'cards'} &nbsp; · &nbsp;{' '}
                    </>
                  )}
                  {item.daysRemaining} {item.daysRemaining === 1 ? 'day' : 'days'} left
                </small>
              </div>
              <Btn
                disabled={a.busy}
                tone="plain"
                icon={Undo2}
                pending={a.active === 'restore:' + item.id}
                onClick={() =>
                  a.run(async () => {
                    await api('/trash/' + item.entityType + '/' + item.id + '/restore', 'POST')
                    await refresh()
                    toast('Restored.')
                  }, 'restore:' + item.id)
                }
              >
                Restore
              </Btn>
              <button
                className="circle"
                aria-label={'Trash details for ' + item.name}
                onClick={() => setDetails(item)}
              >
                <Ellipsis size={20} />
              </button>
            </div>
          ))}
        </div>
      )}
      {details && (
        <Modal title={details.name || 'Trash details'} onClose={() => setDetails(undefined)}>
          <p>{details.entityType === 'deck' ? 'Deck' : 'Note in ' + (details.deckName || 'deck')}</p>
          <p>
            Deleted: {new Date(details.deletedAt).toLocaleString('en-GB', { timeZone: user.timezone })}
          </p>
          <p>
            Restore before:{' '}
            {new Date(details.purgeAt).toLocaleString('en-GB', { timeZone: user.timezone })}
          </p>
        </Modal>
      )}
    </>
  )
}
function Scheduling() {
  const q = usePresets(),
    decks = useDecks(),
    [url] = useSearchParams()
  const [selected, pick] = useState(''),
    [creating, set] = useState(false),
    [deckId, choose] = useState(url.get('deck') || ''),
    [renaming, rename] = useState(false)
  const deck = decks.data?.decks.find((d) => d.deckId === deckId) || decks.data?.decks[0]
  const active =
    q.data?.presets?.find((p) => p.presetId === (selected || deck?.fsrsPresetId)) || q.data?.presets?.[0]
  if (q.error || decks.error)
    return <Problem error={q.error || decks.error} retry={q.error ? q.refetch : decks.refetch} />
  if (q.isPending || decks.isPending) return <Loading variant="scheduling" />
  if (!active) return <Problem error="No scheduling presets available." retry={q.refetch} />
  return (
    <>
      <div className="row spread wrap preset-tools">
        <h2 className="compact-heading">FSRS scheduling</h2>
        <Btn tone="plain" icon={Plus} onClick={() => set(true)}>
          New preset
        </Btn>
      </div>
      <div className="preset-columns">
        <Label label="Deck">
          <select
            value={deck?.deckId || ''}
            disabled={!deck}
            onChange={(e) => {
              choose(e.target.value)
              pick('')
              rename(false)
            }}
          >
            {!deck && <option value="">No active deck</option>}
            {decks.data.decks.map((d) => (
              <option key={d.deckId} value={d.deckId}>
                {d.name}
              </option>
            ))}
          </select>
        </Label>
        <Label label="Preset">
          <select
            aria-label="FSRS preset"
            value={active.presetId}
            onChange={(e) => {
              if (e.target.value === 'rename-preset') {
                rename(true)
                return
              }
              pick(e.target.value)
              rename(false)
            }}
          >
            {q.data?.presets?.map((p) => (
              <option value={p.presetId} key={p.presetId}>
                {p.name}
              </option>
            ))}
            <option value="rename-preset">Rename preset…</option>
          </select>
        </Label>
      </div>
      <PresetForm
        key={active.presetId + ':' + (deck?.deckId || '')}
        initial={active}
        assigned={deck?.deckId}
        renaming={renaming}
        onSaved={() => rename(false)}
      />
      {creating && (
        <Modal title="New preset" onClose={() => set(false)}>
          <PresetForm
            initial={active}
            onCancel={() => set(false)}
            onSaved={(presetId, deckId) => {
              if (deckId) choose(deckId)
              pick(presetId)
              rename(false)
              set(false)
            }}
          />
        </Modal>
      )}
    </>
  )
}
function PresetForm({
  initial,
  assigned,
  renaming,
  onCancel,
  onSaved,
}: {
  initial: Preset
  assigned?: string
  renaming?: boolean
  onCancel?: () => void
  onSaved: (id: string, deck: string) => void
}) {
  const creating = !!onCancel
  const pending = useRef<{ body: string; key: string } | null>(null)
  const retentionHint = useId()
  const [name, rename] = useState(creating ? '' : initial.name),
    [retention, retain] = useState(Math.round(initial.desiredRetention * 100)),
    [fresh, setNew] = useState(initial.newCardsPerDay),
    [reviews, setReviews] = useState(initial.maxReviewsPerDay),
    [steps, input] = useState(initial.relearningSteps?.join(' ') || '10m'),
    [now, apply] = useState(false),
    [deck, choose] = useState('')
  const a = useAction(),
    toast = useToast(),
    decks = useDecks()
  return (
    <form
      id={creating ? undefined : 'settings-edit'}
      className={creating ? 'stack preset-new' : 'stack preset-form'}
      onSubmit={(e) => {
        e.preventDefault()
        void a.run(async () => {
          const payload = {
            name,
            desiredRetention: retention / 100,
            newCardsPerDay: fresh,
            maxReviewsPerDay: reviews,
            relearningSteps: steps.trim().split(/\s+/),
            applyToExistingNow: now,
            applyToDeckId: creating ? deck || undefined : assigned,
            ...(creating && { cloneFromPresetId: initial.presetId }),
          }
          const body = JSON.stringify(payload)
          if (pending.current?.body !== body) pending.current = { body, key: crypto.randomUUID() }
          const saved = await api<Preset>(
            creating ? '/fsrs-presets' : '/fsrs-presets/' + initial.presetId,
            creating ? 'POST' : 'PUT',
            payload,
            undefined,
            pending.current.key,
          )
          pending.current = null
          await refresh()
          toast('Scheduling preset saved.')
          apply(false)
          onSaved(saved.presetId, deck)
        })
      }}
    >
      {creating && <p>Start from your existing {initial.name} settings.</p>}
      {(creating || renaming) && (
        <Label label="Preset name">
          <input
            maxLength={60}
            required
            pattern=".*\S.*"
            value={name}
            onChange={(e) => rename(e.target.value)}
          />
        </Label>
      )}
      {creating ? (
        <Label label="Apply to">
          <select value={deck} onChange={(e) => choose(e.target.value)}>
            <option value="">Keep current assignments</option>
            {decks.data?.decks.map((d) => (
              <option key={d.deckId} value={d.deckId}>
                {d.name}
              </option>
            ))}
          </select>
        </Label>
      ) : (
        <>
          <label className="field retention">
            <span className="row spread">
              Desired retention <span aria-hidden="true">{retention}%</span>
            </span>
            <Range
              min={70}
              max={99}
              value={retention}
              aria-valuetext={retention + '%'}
              aria-label="Desired retention"
              aria-describedby={retentionHint}
              onChange={(e) => retain(+e.target.value)}
            />
            <small className="row spread" aria-hidden="true">
              <span>70%</span>
              <span>90%</span>
              <span>100%</span>
            </small>
            <small id={retentionHint}>
              A higher target usually means more frequent reviews.{' '}
              {retention === 99 && 'Maximum target: 99%.'}
            </small>
          </label>
          <div className="preset-columns limits">
            <Label label="New cards / day">
              <input
                type="number"
                min="0"
                max="500"
                value={fresh}
                onChange={(e) => setNew(+e.target.value)}
              />
            </Label>
            <Label label="Max reviews / day">
              <input
                type="number"
                required
                min="1"
                max="2000"
                value={reviews}
                onChange={(e) => setReviews(+e.target.value)}
              />
            </Label>
            <Label label="Relearning steps">
              <input
                required
                placeholder="e.g. 10m 1h"
                value={steps}
                onChange={(e) => input(e.target.value)}
              />
            </Label>
          </div>
          <div className="apply-now">
            <Toggle label="Apply to existing cards now" value={now} onChange={apply} />
            <small>
              {now
                ? 'Recalculate due dates for every deck using this preset.'
                : 'Leave off to update each card at its next review.'}
            </small>
          </div>
        </>
      )}
      <Problem error={a.error} />
      {creating ? (
        <div className="row spread wrap">
          <Btn tone="plain" icon={null} onClick={onCancel} disabled={a.busy}>
            Cancel
          </Btn>
          <Btn type="submit" icon={Plus} pending={a.busy} disabled={!name.trim()}>
            Create preset
          </Btn>
        </div>
      ) : (
        <SaveChanges busy={a.busy} />
      )}
    </form>
  )
}
// Format only the selected time zone with its current UTC offset. Keep the
// identifier as the form value, including canonical names and user aliases.
function zoneLabel(zone: string) {
  const offset = new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'shortOffset' })
    .formatToParts()
    .find((part) => part.type === 'timeZoneName')
    ?.value.replace('GMT', 'UTC')
  if (zone === 'UTC') return 'UTC'
  const name = ['Asia/Saigon', 'Asia/Ho_Chi_Minh'].includes(zone)
    ? 'Ho Chi Minh City'
    : zone.split('/').at(-1)?.replaceAll('_', ' ')
  return name + ' (' + offset + ')'
}
function SyncRow() {
  const user = useUser(),
    queue = useOutbox(user.userId),
    fetching = useIsFetching()
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const sync = () => setOnline(navigator.onLine)
    window.addEventListener('online', sync)
    window.addEventListener('offline', sync)
    return () => {
      window.removeEventListener('online', sync)
      window.removeEventListener('offline', sync)
    }
  }, [])
  const status = !online
    ? 'Offline'
    : queue.error
      ? 'Not synced'
      : fetching || queue.count
        ? 'Syncing'
        : 'Sync complete'
  const timeZone = user.timezone,
    date = new Date(user.lastSyncedAt)
  const day =
    date.toLocaleDateString('en-US', { timeZone }) ===
    new Date().toLocaleDateString('en-US', { timeZone })
      ? 'today'
      : date.toLocaleDateString('en-US', { timeZone, dateStyle: 'medium' })
  return (
    <div className="account-action">
      <span>
        <strong>{status}</strong>
        <small>
          Last synced {day} at{' '}
          {date.toLocaleTimeString('en-US', { timeZone, hour: 'numeric', minute: '2-digit' })}
        </small>
      </span>
      <RefreshCw size={20} />
    </div>
  )
}
function Account({ study }: { study: boolean }) {
  const user = useUser(),
    a = useAction(),
    toast = useToast()
  const [changes, set] = useState<Schemas['UpdateProfileRequest']>({}),
    [image, avatar] = useState<File>()
  const v = { ...user, ...changes }
  function edit(patch: Schemas['UpdateProfileRequest']) {
    set({ ...changes, ...patch })
  }
  return (
    <>
      <form
        id="settings-edit"
        className={study ? 'stack study-prefs' : 'stack account-prefs'}
        onSubmit={(e) => {
          e.preventDefault()
          void a.run(async () => {
            const update = { ...changes }
            if (image) update.avatarMediaId = (await upload('image', image)).mediaId
            const u = await api<User>('/me', 'PATCH', update)
            queryClient.setQueryData(['/me'], u)
            set({})
            avatar(undefined)
            toast('Changes saved.')
          }, 'save')
        }}
      >
        {study ? (
          <>
            <div className="row">
              <Label label="Daily goal">
                <span className="goal-field">
                  <input
                    list="goal-options"
                    aria-label="Daily goal (minutes)"
                    required
                    type="number"
                    min={1}
                    max={240}
                    value={v.dailyGoalMinutes || ''}
                    onChange={(e) => edit({ dailyGoalMinutes: +e.target.value })}
                  />
                  <span aria-hidden="true">
                    {v.dailyGoalMinutes
                      ? v.dailyGoalMinutes + (v.dailyGoalMinutes === 1 ? ' minute' : ' minutes')
                      : ''}
                    <ChevronDown size={18} />
                  </span>
                  <datalist id="goal-options">
                    {[5, 10, 15, 20, 30, 45, 60].map((v) => (
                      <option key={v} value={v}>
                        {v} minutes
                      </option>
                    ))}
                  </datalist>
                </span>
              </Label>
              <Label label="Reminder">
                <input
                  type="time"
                  required
                  value={v.reminderTime}
                  onChange={(e) => edit({ reminderTime: e.target.value })}
                />
              </Label>
            </div>
            <div className="row">
              <Label label="Time zone">
                <select value={v.timezone} onChange={(e) => edit({ timezone: e.target.value })}>
                  {[
                    ...new Set([
                      v.timezone,
                      'UTC',
                      'Asia/Ho_Chi_Minh',
                      ...Intl.supportedValuesOf('timeZone'),
                    ]),
                  ].map((t) => (
                    <option value={t} key={t}>
                      {t === v.timezone ? zoneLabel(t) : t}
                    </option>
                  ))}
                </select>
              </Label>
              <Label label="Interface language">
                <select disabled>
                  <option>English</option>
                </select>
              </Label>
            </div>
            <div className="switches stack" title="Reminders appear while Flash Go is open.">
              <Toggle
                label="Daily reminder"
                value={v.reminderEnabled}
                onChange={(reminderEnabled) => edit({ reminderEnabled })}
              />
              <Toggle
                label="Play pronunciation automatically"
                value={v.autoPlayAudio}
                onChange={(autoPlayAudio) => edit({ autoPlayAudio })}
              />
              <Toggle
                label="Show keyboard hints"
                value={v.showKeyboardHints}
                onChange={(showKeyboardHints) => edit({ showKeyboardHints })}
              />
            </div>
          </>
        ) : (
          <>
            <div className="row photo-change">
              <span className="avatar" aria-hidden>
                {user.avatarUrl ? (
                  <img alt="" src={mediaUrl(user.avatarUrl)} />
                ) : (
                  user.displayName?.[0]?.toUpperCase() || '?'
                )}
              </span>
              <FilePicker
                aria-label="Change photo"
                action="Change photo"
                filename={image?.name}
                accept={accept.image}
                onChange={(e) => avatar(e.target.files?.[0])}
              />
            </div>
            <div className="row">
              <Label label="Display name">
                <input
                  required
                  maxLength={80}
                  value={v.displayName}
                  onChange={(e) => edit({ displayName: e.target.value })}
                />
              </Label>
              <Label label="Email address">
                <span className="icon-input">
                  <input aria-label="Email" disabled value={user.email} />
                  <Mail size={18} />
                </span>
              </Label>
            </div>
            <div className="account-actions">
              <SyncRow />
              <button
                type="button"
                className="account-action"
                aria-label="Download account backup"
                aria-busy={a.active === 'backup' || undefined}
                disabled={a.busy}
                onClick={() =>
                  a.run(async () => download(await api<Download>('/account/backup', 'POST')), 'backup')
                }
              >
                <span>
                  <strong>Download a backup</strong>
                  <small>Export your decks, media and study history.</small>
                </span>
                {a.active === 'backup' ? (
                  <LoaderCircle className="action-spinner" aria-hidden="true" size={20} />
                ) : (
                  <DownloadIcon size={20} />
                )}
              </button>
              <button
                type="button"
                className="account-action"
                aria-label="Sign out on other devices"
                aria-busy={a.active === 'revoke' || undefined}
                disabled={a.busy}
                onClick={() =>
                  a.run(async () => {
                    const r = await api<{ revokedCount: number }>('/auth/sessions/revoke-others', 'POST')
                    toast('Signed out on ' + r.revokedCount + ' other devices.')
                  }, 'revoke')
                }
              >
                <span>
                  <strong>Sign out on other devices</strong>
                  <small>Keep this browser signed in.</small>
                </span>
                {a.active === 'revoke' ? (
                  <LoaderCircle className="action-spinner" aria-hidden="true" size={20} />
                ) : (
                  <LogOut size={20} />
                )}
              </button>
            </div>
            <details className="provider-options">
              <summary>
                AI assist <ChevronDown size={18} />
              </summary>
              <div className="preset-columns">
                <Label label="AI provider">
                  <select
                    value={v.aiProvider}
                    onChange={(e) => edit({ aiProvider: e.target.value as User['aiProvider'] })}
                  >
                    <option value="workers_ai">Cloudflare Workers AI</option>
                    <option value="gemini_byok">Gemini · Personal key</option>
                  </select>
                </Label>
                <Label label="Gemini API key">
                  <input
                    type="password"
                    autoComplete="new-password"
                    placeholder={user.geminiKeyHint || 'No key configured'}
                    value={changes.geminiApiKey || ''}
                    onChange={(e) => edit({ geminiApiKey: e.target.value || undefined })}
                  />
                </Label>
              </div>
              {user.geminiKeyConfigured && (
                <button
                  type="button"
                  onClick={() => edit({ geminiApiKey: '', aiProvider: 'workers_ai' })}
                >
                  {changes.geminiApiKey === ''
                    ? 'Key will be removed when you save.'
                    : 'Remove saved key'}
                </button>
              )}
            </details>
          </>
        )}
        <Problem error={a.error} />
        <SaveChanges busy={a.busy} pending={a.active === 'save'} />
      </form>
    </>
  )
}
export default function Settings() {
  const user = useUser(),
    { section = 'study' } = useParams(),
    title = sections[section as keyof typeof sections],
    [saveSlot, setSaveSlot] = useState<HTMLDivElement | null>(null)
  return (
    <SaveSlot.Provider value={saveSlot}>
      <Head label={user.displayName + '   /   Flash Go'} title="Settings">
        <div className="settings-save" ref={setSaveSlot} />
      </Head>
      <div className="settings paper">
        <aside className="paper pad stack">
          {Object.entries(sections).map(([path, title]) => {
            const Icon = icons[path as keyof typeof icons]
            return (
              <NavLink to={'/settings/' + path} key={path}>
                <Icon aria-hidden="true" size={20} />
                {title}
              </NavLink>
            )
          })}
          <button className="text-left" onClick={() => signOut()}>
            <LogOut aria-hidden="true" size={20} /> Sign out
          </button>
        </aside>
        <section className="paper pad stack" data-panel={section}>
          {section !== 'scheduling' && <h2 className="compact-heading">{title}</h2>}
          {section === 'study' || section === 'account' ? (
            <Account key={section} study={section === 'study'} />
          ) : section === 'trash' ? (
            <Trash />
          ) : section === 'scheduling' ? (
            <Scheduling />
          ) : section === 'shortcuts' ? (
            <>
              <p>During a review, use these keys to move between cards.</p>
              <div className="shortcut-list">
                {Object.entries({
                  Space: 'Show answer',
                  '1  2  3  4': 'Rate Again, Hard, Good or Easy',
                  R: 'Replay audio',
                  'Ctrl + Z': 'Undo the last rating',
                  B: 'Bookmark card',
                  Esc: 'Pause session',
                  '1 – 8': 'Choose a kanji tile',
                }).map(([key, value]) => (
                  <div className="line spread" key={key}>
                    {value}
                    <kbd>{key}</kbd>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <Link to="/settings/study">Study preferences</Link>
          )}
        </section>
      </div>
    </SaveSlot.Provider>
  )
}
