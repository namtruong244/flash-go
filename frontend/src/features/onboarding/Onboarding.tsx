import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowUpRight, CircleCheck, Circle, Mail } from 'lucide-react'
import { api, queryClient, APIError } from '../../api/client'
import type { Deck, User, Request } from '../../api/models'
import { Logo, art, Btn, Label, Problem, useAction, Modal } from '../../design-system'
import { local, google, useUser, signOut } from '../../app/AuthProvider'

function Account({
  image,
  label,
  title,
  children,
}: {
  image: number
  label: string
  title: string
  children: ReactNode
}) {
  return (
    <>
      <div className="nav">
        <Logo />
      </div>
      <main className="account paper">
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
    })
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
    })
  return (
    <Account
      label={stage === 'email' ? 'Welcome to Flash Go' : 'Sign in by email'}
      title={
        stage === 'email'
          ? 'A little every day.'
          : stage === 'code'
            ? 'Check your email.'
            : 'Code expired.'
      }
      image={11}
    >
      <p>
        {stage === 'email'
          ? 'Sign in or create an account to keep your cards and study history in sync.'
          : stage === 'code'
            ? 'Enter the six-digit code sent to ' + email + '.'
            : 'This code expired. Request a new code to continue.'}
      </p>
      {otp && stage !== 'expired' && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            void (stage === 'code' ? verify() : request())
          }}
        >
          {stage === 'email' ? (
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
            <Label label="Verification code">
              <input
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </Label>
          )}
          <Btn type="submit" disabled={a.busy}>
            {stage === 'email' ? 'Send a sign-in code' : 'Verify code'}
          </Btn>
        </form>
      )}
      {stage === 'email' ? (
        <>
          {otp && <hr />}
          <Btn
            icon={ArrowUpRight}
            tone={otp ? 'plain' : 'ink'}
            disabled={a.busy}
            onClick={() => a.run(google)}
          >
            Continue with Google
          </Btn>
          {local && (
            <Btn tone="plain" disabled={a.busy} onClick={() => a.run(() => login('dev'))}>
              Continue locally
            </Btn>
          )}
          <small>
            {local
              ? 'Development only · Uses the local Flash Go API.'
              : 'By continuing, you agree to the Terms and Privacy Policy.'}
          </small>
        </>
      ) : (
        <div className="row spread">
          <button onClick={request} disabled={a.busy}>
            Send a new code
          </button>
          <button
            onClick={() => {
              set('email')
              a.setError('')
            }}
          >
            Use another email
          </button>
        </div>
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
    })
  if (step === 1)
    return (
      <Account label="Setup   /   1 of 2" title="Make a study plan." image={9}>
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
          <Label label="Daily study goal (minutes)">
            <input
              type="number"
              min={1}
              max={240}
              required
              value={goal || ''}
              onChange={(e) => setGoal(+e.target.value)}
            />
          </Label>
          <div className="row">
            <Label label="Daily reminder">
              <input type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
            </Label>
            <Label label="Time zone">
              <select value={zone} onChange={(e) => setZone(e.target.value)}>
                {[
                  ...new Set([zone, 'UTC', 'Asia/Ho_Chi_Minh', ...Intl.supportedValuesOf('timeZone')]),
                ].map((z) => (
                  <option key={z}>{z}</option>
                ))}
              </select>
            </Label>
          </div>
          <small>You can change your goal and reminders in Settings.</small>
          <Problem error={a.error} />
          <Btn type="submit" disabled={a.busy || !name.trim()}>
            Continue
          </Btn>
        </form>
        <button onClick={() => signOut()}>Sign out</button>
      </Account>
    )
  return (
    <Account
      label="Setup   /   2 of 2"
      title="Your first deck."
      image={starter === 'starter_english' ? 1 : 12}
    >
      <p>Choose a starter deck or bring your own notes.</p>
      {(
        [
          ['starter_english', 'English in Motion', 'Vocabulary', 1],
          ['starter_japanese', 'Everyday Japanese', 'Kanji', 12],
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
          {starter === key ? <CircleCheck /> : <Circle />}
        </button>
      ))}
      {!empty && <Problem error={a.error} />}
      <Btn disabled={a.busy} onClick={() => finish(starter)}>
        Add deck and start
      </Btn>
      <div className="row spread">
        <button onClick={() => setEmpty(true)}>Create an empty deck</button>
        <button disabled={a.busy} onClick={() => finish('import_redirect')}>
          Import a file ↗
        </button>
      </div>
      {empty && (
        <Modal title="Create an empty deck" onClose={() => setEmpty(false)}>
          <Label label="Deck name">
            <input value={deckName} maxLength={100} onChange={(e) => setDeckName(e.target.value)} />
          </Label>
          <Problem error={a.error} />
          <Btn disabled={a.busy || !deckName.trim()} onClick={() => finish('empty_deck')}>
            Create deck
          </Btn>
        </Modal>
      )}
    </Account>
  )
}
