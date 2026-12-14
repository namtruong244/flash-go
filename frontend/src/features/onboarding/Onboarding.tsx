import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowUpRight, CircleCheck, Circle, Mail, CircleAlert, RefreshCw } from 'lucide-react'
import { api, queryClient, APIError } from '../../api/client'
import type { Deck, User, Request } from '../../api/models'
import { Logo, art, Btn, Label, Problem, useAction, Modal } from '../../design-system'
import { local, google, useUser, signOut } from '../../app/AuthProvider'

import './Onboarding.css'

function Account({
  variant,
  action,
  image,
  label,
  title,
  children,
}: {
  variant: string
  action?: ReactNode
  image: number
  label: string
  title: string
  children: ReactNode
}) {
  return (
    <>
      <div className="nav">
        <Logo />
        {action}
      </div>
      <main className={'account paper account-' + variant}>
        <img className="cover" alt="" src={art(image)} />
        <section className="stack">
          <div className="eyebrow">{label}</div>
          <h1>{title}</h1>
          {children}
        </section>
      </main>
    </>
  )
}
// One native field for paste, one-time-code autofill and keyboard editing.
// The six visual cells mirror the value and show the actual selection.
function CodeField({
  code,
  expired,
  change,
}: {
  code: string
  expired: boolean
  change: (value: string) => void
}) {
  const [selection, select] = useState([0, 0])
  return (
    <div className="verification">
      <input
        autoFocus
        aria-label="Verification code"
        aria-invalid={expired}
        readOnly={expired}
        required
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        value={code}
        onSelect={(e) =>
          select([e.currentTarget.selectionStart ?? 0, e.currentTarget.selectionEnd ?? 0])
        }
        onClick={(e) => {
          const input = e.currentTarget,
            bounds = input.getBoundingClientRect()
          const index = Math.min(
            code.length,
            Math.max(0, Math.floor((6 * (e.clientX - bounds.left)) / bounds.width)),
          )
          if (input.selectionStart === input.selectionEnd) input.setSelectionRange(index, index + 1)
        }}
        onChange={(e) => {
          const value = e.target.value.replace(/[^0-9]/g, '')
          const cursor = Math.min(value.length, e.target.selectionStart ?? value.length)
          select([cursor, cursor])
          change(value)
        }}
      />
      {Array.from({ length: 6 }, (_, i) => (
        <span
          key={i}
          aria-hidden="true"
          className={
            i >= selection[0] && i < selection[1]
              ? 'selected'
              : i === Math.min(selection[0], 5)
                ? 'current'
                : ''
          }
        >
          {code[i]}
        </span>
      ))}
    </div>
  )
}
export function Welcome({ login, error }: { login: (token: string) => Promise<void>; error: string }) {
  const [email, setEmail] = useState(''),
    [stage, set] = useState<'email' | 'code' | 'expired'>('email'),
    [code, setCode] = useState('')
  const a = useAction()
  const [challenge, setChallenge] = useState('')
  const otp = import.meta.env.VITE_EMAIL_OTP === 'true'
  const request = () =>
    a.run(async () => {
      const r = await api<{ challenge: string }>('/auth/email-otp/request', 'POST', { email })
      setChallenge(r.challenge)
      setCode('')
      set('code')
    }, 'request')
  const verify = () =>
    a.run(async () => {
      try {
        const r = await api<{ accessToken?: string; access_token?: string }>(
          '/auth/email-otp/verify',
          'POST',
          { email, code, challenge },
        )
        await login(r.accessToken || r.access_token || '')
      } catch (e) {
        if (e instanceof APIError && e.status === 410) {
          set('expired')
          return
        }
        throw e
      }
    }, 'verify')
  const emailStage = stage === 'email'
  const expired = stage === 'expired'
  return (
    <Account
      variant={stage}
      label={emailStage ? 'Welcome to Flash Go' : 'Email verification'}
      title={emailStage ? 'A little every day.' : 'Check your inbox.'}
      image={11}
      action={
        emailStage &&
        local && (
          <button disabled={a.busy} onClick={() => a.run(() => login('dev'))}>
            Continue locally
          </button>
        )
      }
    >
      <p>
        {emailStage ? (
          <>
            Sign in or create an account to keep your cards
            <br className="intro-break" /> and study history in sync.
          </>
        ) : (
          <>
            Enter the six-digit code sent to {email}.<br />
            The code expires in 10 minutes.
          </>
        )}
      </p>
      {otp && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            void (stage === 'code' ? verify() : request())
          }}
        >
          {emailStage ? (
            <Label label="Email address">
              <div className="icon-input">
                <input
                  type="email"
                  required
                  maxLength={254}
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
                <Mail size={18} />
              </div>
            </Label>
          ) : (
            <CodeField key={challenge} code={code} expired={expired} change={setCode} />
          )}
          {expired && (
            <div role="alert" className="row expired-code">
              <CircleAlert size={20} />
              This code expired. Request a new code to continue.
            </div>
          )}
          <Btn
            type="submit"
            disabled={a.busy}
            pending={a.active === 'request' || a.active === 'verify'}
            icon={expired ? RefreshCw : undefined}
          >
            {emailStage ? 'Send a sign-in code' : expired ? 'Send a new code' : 'Verify and continue'}
          </Btn>
        </form>
      )}
      {emailStage ? (
        <>
          {otp && <hr />}
          <Btn
            icon={ArrowUpRight}
            tone={otp ? 'plain' : 'ink'}
            disabled={a.busy}
            pending={a.active === 'google'}
            onClick={() => a.run(google, 'google')}
          >
            Continue with Google
          </Btn>
          <small>
            {local
              ? 'Development only · Uses the local Flash Go API.'
              : 'By continuing, you agree to the Terms and Privacy Policy.'}
          </small>
        </>
      ) : (
        <>
          <div className="row spread wrap">
            {!expired && (
              <button onClick={request} disabled={a.busy}>
                Resend code
              </button>
            )}
            <button
              disabled={a.busy}
              onClick={() => {
                set('email')
                a.setError('')
              }}
            >
              Use another email
            </button>
          </div>
          {!expired && <small>Check your spam folder if the email hasn’t arrived.</small>}
        </>
      )}
      <Problem error={a.error || error} />
    </Account>
  )
}
export function Onboarding() {
  const user = useUser(),
    a = useAction(),
    navigate = useNavigate()
  const [step, setStep] = useState(1),
    [name, setName] = useState(user.displayName || ''),
    [goal, setGoal] = useState(user.dailyGoalMinutes || 10),
    [time, setTime] = useState(user.reminderTime || '08:00'),
    [zone, setZone] = useState(user.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone)
  const [starter, pick] = useState<'starter_japanese' | 'starter_english'>('starter_english'),
    [empty, setEmpty] = useState(false),
    [deckName, setDeckName] = useState('')
  const finish = (action: Request<'/onboarding/first-deck'>['action']) =>
    a.run(async () => {
      const deck = await api<Deck>('/onboarding/first-deck', 'POST', {
        action,
        ...(deckName && { deckName }),
      })
      navigate(
        action === 'empty_deck'
          ? '/decks/' + deck.deckId
          : action === 'import_redirect'
            ? '/decks?import=yes'
            : '/',
        { replace: true },
      )
      await queryClient.invalidateQueries({ queryKey: ['/me'] })
    }, action)
  if (step === 1)
    return (
      <Account
        variant="plan"
        action={<button onClick={() => signOut()}>Sign out</button>}
        label="Setup   /   1 of 2"
        title="Make a study plan."
        image={9}
      >
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            void a.run(async () => {
              const saved = await api<User>('/onboarding/study-plan', 'POST', {
                displayName: name.trim(),
                dailyGoalMinutes: goal,
                reminderTime: time,
                timezone: zone,
              })
              queryClient.setQueryData(['/me'], saved)
              setStep(2)
            })
          }}
        >
          <Label label="Your name">
            <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          </Label>
          <Label label="Daily study goal">
            <select required value={goal} onChange={(e) => setGoal(+e.target.value)}>
              {Array.from({ length: 240 }, (_, i) => (
                <option key={i} value={i + 1}>
                  {i + 1} {i === 0 ? 'minute' : 'minutes'}
                </option>
              ))}
            </select>
          </Label>
          <div className="field">
            <label htmlFor="reminder-time" className="eyebrow">
              Daily reminder
            </label>
            <div className="plan-reminder">
              <input
                id="reminder-time"
                type="time"
                required
                value={time}
                onChange={(e) => setTime(e.target.value)}
              />
              <span aria-hidden="true">·</span>
              <select aria-label="Time zone" value={zone} onChange={(e) => setZone(e.target.value)}>
                {[
                  ...new Set([zone, 'UTC', 'Asia/Ho_Chi_Minh', ...Intl.supportedValuesOf('timeZone')]),
                ].map((z) => (
                  <option key={z} value={z}>
                    {z === 'Asia/Ho_Chi_Minh' ? 'Ho Chi Minh City' : z.replaceAll('_', ' ')}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <small>You can change your goal and reminders in Settings.</small>
          <Problem error={a.error} />
          <Btn type="submit" pending={a.busy} disabled={!name.trim()}>
            Continue
          </Btn>
        </form>
      </Account>
    )
  return (
    <Account
      variant="starter"
      label="Setup   /   2 of 2"
      title="Your first deck."
      image={starter === 'starter_english' ? 1 : 12}
    >
      <p>Choose a starter deck or bring your own notes.</p>
      {(
        [
          ['starter_english', 'English in Motion', '15 cards · Vocabulary', 1],
          ['starter_japanese', 'Everyday Japanese', '16 cards · Kanji', 12],
        ] as const
      ).map(([key, title, description, num]) => (
        <button
          key={key}
          className="row choice"
          aria-pressed={starter === key}
          onClick={() => pick(key)}
        >
          <img alt="" src={art(num)} />
          <div className="grow">
            <strong>{title}</strong>
            <small>{description}</small>
          </div>
          {starter === key ? <CircleCheck size={20} /> : <Circle size={20} />}
        </button>
      ))}
      {!empty && <Problem error={a.error} />}
      <Btn disabled={a.busy} pending={a.active?.startsWith('starter_')} onClick={() => finish(starter)}>
        Add deck and start
      </Btn>
      <div className="row spread">
        <button onClick={() => setEmpty(true)}>Create an empty deck</button>
        <button
          disabled={a.busy}
          aria-busy={a.active === 'import_redirect' || undefined}
          onClick={() => finish('import_redirect')}
        >
          Import a file ↗
        </button>
      </div>
      {empty && (
        <Modal title="Create an empty deck" onClose={() => setEmpty(false)}>
          <Label label="Deck name">
            <input value={deckName} maxLength={100} onChange={(e) => setDeckName(e.target.value)} />
          </Label>
          <Problem error={a.error} />
          <Btn
            disabled={a.busy || !deckName.trim()}
            pending={a.active === 'empty_deck'}
            onClick={() => finish('empty_deck')}
          >
            Create deck
          </Btn>
        </Modal>
      )}
    </Account>
  )
}
