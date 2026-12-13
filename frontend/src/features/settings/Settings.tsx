import { useState, useRef } from 'react'
import { NavLink, useParams, Link } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { api, queryClient, refresh, useApi, useDecks, usePresets } from '../../api/client'
import type { Download, Preset, Schemas, User } from '../../api/models'
import {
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
import { useUser, signOut } from '../../app/AuthProvider'
import { download } from '../decks/ImportExportModals'
import { accept, upload } from '../../lib/upload'

const sections = {
  study: 'Study preferences',
  scheduling: 'FSRS scheduling',
  account: 'Account',
  shortcuts: 'Keyboard shortcuts',
  trash: 'Trash',
}
type Item = { id: string; name: string; entityType: 'note' | 'deck'; daysRemaining: number }
function Trash() {
  const q = useApi<{ items: Item[] }>('/trash'),
    a = useAction(),
    toast = useToast()
  return (
    <>
      <p>Restore your notes and decks with their full review history for up to 30 days.</p>
      <Problem error={a.error || q.error} />
      {q.isPending ? (
        <Loading />
      ) : !q.data?.items?.length ? (
        <h3>Trash is empty.</h3>
      ) : (
        q.data?.items.map((item) => (
          <div className="line" key={item.id}>
            <div className="grow">
              <strong>{item.name || item.entityType}</strong>
              <small>
                {item.entityType} · {item.daysRemaining} days remaining
              </small>
            </div>
            <Btn
              disabled={a.busy}
              tone="plain"
              onClick={() =>
                a.run(async () => {
                  await api('/trash/' + item.entityType + '/' + item.id + '/restore', 'POST')
                  await refresh()
                  toast('Restored.')
                })
              }
            >
              Restore
            </Btn>
          </div>
        ))
      )}
    </>
  )
}
function Scheduling() {
  const q = usePresets(),
    [selected, pick] = useState(''),
    [creating, set] = useState(false)
  const active = q.data?.presets?.find((p) => p.presetId === selected) || q.data?.presets?.[0]
  return (
    <>
      <Problem error={q.error} />
      <div className="row spread">
        <select
          aria-label="FSRS preset"
          value={active?.presetId || ''}
          onChange={(e) => pick(e.target.value)}
        >
          {q.data?.presets?.map((p) => (
            <option value={p.presetId} key={p.presetId}>
              {p.name}
            </option>
          ))}
        </select>
        <Btn tone="plain" icon={Plus} onClick={() => set(true)}>
          New preset
        </Btn>
      </div>
      {active && <PresetForm key={active.presetId} initial={active} />}
      {creating && active && (
        <Modal title="New FSRS preset" onClose={() => set(false)}>
          <PresetForm
            initial={active}
            onCreate={(id) => {
              pick(id)
              set(false)
            }}
          />
        </Modal>
      )}
    </>
  )
}
function PresetForm({ initial, onCreate }: { initial: Preset; onCreate?: (id: string) => void }) {
  const pending = useRef<{ body: string; key: string } | null>(null)
  const [name, rename] = useState(onCreate ? '' : initial.name),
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
      className="stack"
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
            applyToDeckId: deck || undefined,
            ...(onCreate && { cloneFromPresetId: initial.presetId }),
          }
          const body = JSON.stringify(payload)
          if (pending.current?.body !== body) pending.current = { body, key: crypto.randomUUID() }
          const saved = await api<Preset>(
            onCreate ? '/fsrs-presets' : '/fsrs-presets/' + initial.presetId,
            onCreate ? 'POST' : 'PUT',
            payload,
            undefined,
            pending.current.key,
          )
          pending.current = null
          await refresh()
          toast('Scheduling preset saved.')
          onCreate?.(saved.presetId)
        })
      }}
    >
      <Label label="Preset name">
        <input maxLength={60} required value={name} onChange={(e) => rename(e.target.value)} />
      </Label>
      <Label label="Assign to a deck">
        <select value={deck} onChange={(e) => choose(e.target.value)}>
          <option value="">Keep current assignments</option>
          {decks.data?.decks.map((d) => (
            <option key={d.deckId} value={d.deckId}>
              {d.name}
            </option>
          ))}
        </select>
      </Label>
      <Label label={'Desired retention  ·  ' + retention + '%'}>
        <input
          type="range"
          min={70}
          max={99}
          value={retention}
          onChange={(e) => retain(+e.target.value)}
        />
      </Label>
      <div className="row">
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
      </div>
      <Label label="Relearning steps (e.g. 10m 1h)">
        <input required value={steps} onChange={(e) => input(e.target.value)} />
      </Label>
      <Toggle label="Apply to existing cards now" value={now} onChange={apply} />
      <Problem error={a.error} />
      <Btn type="submit" disabled={a.busy}>
        {onCreate ? 'Create preset' : 'Save changes'}
      </Btn>
    </form>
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
        className="stack"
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
          })
        }}
      >
        {study ? (
          <>
            <div className="row">
              <Label label="Daily goal (minutes)">
                <input
                  required
                  type="number"
                  min={1}
                  max={240}
                  value={v.dailyGoalMinutes || ''}
                  onChange={(e) => edit({ dailyGoalMinutes: +e.target.value })}
                />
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
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </Label>
              <Label label="Interface language">
                <select disabled>
                  <option>English</option>
                </select>
              </Label>
            </div>
            <small>Reminders appear while Flash Go is open.</small>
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
          </>
        ) : (
          <>
            <div className="row">
              <Label label="Display name">
                <input
                  required
                  maxLength={80}
                  value={v.displayName}
                  onChange={(e) => edit({ displayName: e.target.value })}
                />
              </Label>
              <Label label="Email">
                <input disabled value={user.email} />
              </Label>
            </div>
            <Label label="Profile image">
              <input type="file" accept={accept.image} onChange={(e) => avatar(e.target.files?.[0])} />
            </Label>
            <small>
              Last synced:{' '}
              {new Date(user.lastSyncedAt).toLocaleString('en-GB', { timeZone: user.timezone })}
            </small>
            <hr />
            <h3>AI assist</h3>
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
            {user.geminiKeyConfigured && (
              <button type="button" onClick={() => edit({ geminiApiKey: '', aiProvider: 'workers_ai' })}>
                {changes.geminiApiKey === '' ? 'Key will be removed when you save.' : 'Remove saved key'}
              </button>
            )}
          </>
        )}
        <Problem error={a.error} />
        <Btn disabled={a.busy} type="submit">
          Save changes
        </Btn>
      </form>
      {!study && (
        <>
          <hr />
          <Btn
            tone="plain"
            disabled={a.busy}
            onClick={() => a.run(async () => download(await api<Download>('/account/backup', 'POST')))}
          >
            Download account backup
          </Btn>
          <Btn
            tone="plain"
            disabled={a.busy}
            onClick={() =>
              a.run(async () => {
                const r = await api<{ revokedCount: number }>('/auth/sessions/revoke-others', 'POST')
                toast('Signed out on ' + r.revokedCount + ' other devices.')
              })
            }
          >
            Sign out on other devices
          </Btn>
        </>
      )}
    </>
  )
}
export default function Settings() {
  const user = useUser(),
    { section = 'study' } = useParams(),
    title = sections[section as keyof typeof sections]
  return (
    <>
      <Head label={user.displayName + '   /   Flash Go'} title="Settings" />
      <div className="settings">
        <aside className="paper pad stack">
          {Object.entries(sections).map(([path, title]) => (
            <NavLink to={'/settings/' + path} key={path}>
              {title}
            </NavLink>
          ))}
          <hr />
          <button className="text-left" onClick={() => signOut()}>
            Sign out
          </button>
        </aside>
        <section className="paper pad stack">
          <h2 className="compact-heading">{title}</h2>
          {section === 'study' || section === 'account' ? (
            <Account study={section === 'study'} />
          ) : section === 'trash' ? (
            <Trash />
          ) : section === 'scheduling' ? (
            <Scheduling />
          ) : section === 'shortcuts' ? (
            Object.entries({
              Space: 'Show answer / Back to question',
              '1–4': 'Rate a card / select a cloze choice',
              '1–8': 'Pick a kanji tile',
              B: 'Bookmark',
              R: 'Replay audio',
              'Ctrl + Z': 'Undo last rating',
              Esc: 'Pause session',
            }).map(([key, value]) => (
              <div className="line spread" key={key}>
                {value}
                <kbd>{key}</kbd>
              </div>
            ))
          ) : (
            <Link to="/settings/study">Study preferences</Link>
          )}
        </section>
      </div>
    </>
  )
}
