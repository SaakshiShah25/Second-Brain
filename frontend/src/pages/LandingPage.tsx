import { useEffect, useLayoutEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { track } from '../lib/track'
import { ArrowRight, BookMarked, Check, ChevronDown, Moon, Sparkles, Sun } from 'lucide-react'
import { useJoinWaitlist, useSeats } from '../api/launch'
import ConfiaLogo from '../components/ConfiaLogo'
import { AskScreen, CaptureDemo, Phone, SpacesScreen, TodayScreen } from '../components/landing/Screens'
import TryBox from '../components/landing/TryBox'
import { AskStage, FeatureTiles, HowItWorks, Moments, Reveal, SortStage, type Step } from '../components/landing/Sections'

// What a logged-out visitor sees at the home address (see auth/RequireAuth.tsx). One job: say what MyConfía is
// in a line, show it working, and get them to try it. Everything shown in the phones is made-up sample data.

const LINKEDIN = 'https://www.linkedin.com/company/myconfia/'
const START = '/login?mode=signup'

// Scrolls the page to a section. A plain #link did nothing on some phones: the page scrolls inside its own container, and the
// arrow also sat under the hero's artwork, so the tap never reached it.
function jumpTo(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

const STEPS: Step[] = [
  { n: '1', t: 'Say it', d: 'Talk or type, as messy as it comes. It lands in the right space - Work, Family, a trip, anything you have made.', screen: <CaptureDemo still />, label: 'The chat screen after a note was filed' },
  { n: '2', t: 'See it on your list', d: 'Overdue, today, urgent and upcoming. A filled bell means a reminder is set.', screen: <TodayScreen />, label: 'The Today screen with overdue and due to-dos' },
  { n: '3', t: 'Find it in its space', d: 'Make a space for anything. Work keeps the meeting note and the report together; Family keeps the call to mom.', screen: <SpacesScreen />, label: 'The Spaces screen with four example spaces and a button to make a new one' },
  { n: '4', t: 'Ask, and get the answer', d: 'Days later, ask about it and get the answer with the note it came from.', screen: <AskScreen />, label: 'Asking a question and getting an answer from your notes' },
]

function LinkedInIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M20.45 20.45h-3.56v-5.57c0-1.33-.03-3.04-1.85-3.04-1.86 0-2.14 1.45-2.14 2.94v5.67H9.35V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28zM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13zM7.12 20.45H3.56V9h3.56v11.45zM22.22 0H1.77C.79 0 0 .77 0 1.73v20.54C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.73C24 .77 23.2 0 22.22 0z" />
    </svg>
  )
}

// The free seats are real: this is the number the backend counts (seats.py). While some are left the page says "Limited free spots" (never the number); once they are
// gone the same place becomes an email box for the waitlist. If the count cannot be read, the normal button shows and nothing is claimed.
function WaitlistForm({ className = '' }: { className?: string }) {
  const join = useJoinWaitlist()
  const [email, setEmail] = useState('')
  const [website, setWebsite] = useState('')   // hidden: only a bot fills it in
  const [problem, setProblem] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    setProblem('')
    join.mutate({ email: email.trim(), website }, { onError: () => setProblem('That did not go through. Check the address and try again.') })
  }
  if (join.isSuccess) {
    return (
      <p role="status" className={`inline-flex items-center gap-2 rounded-2xl bg-accent-soft px-4 py-3 text-[0.9375rem] font-medium text-text ${className}`}>
        <Check size={18} strokeWidth={2.6} className="flex-shrink-0 text-success" /> You are on the list. We will email you when a seat opens.
      </p>
    )
  }
  return (
    <form onSubmit={submit} className={`w-full max-w-md ${className}`}>
      <div className="flex flex-col gap-2 sm:flex-row">
        <label className="sr-only" htmlFor="waitlist-email">Your email</label>
        <input
          id="waitlist-email"
          type="email"
          required
          autoComplete="email"
          inputMode="email"
          placeholder="you@email.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="h-12 min-w-0 flex-1 rounded-full border border-border-strong bg-bg-card px-5 text-base text-text placeholder:text-text-faint focus:border-accent focus:outline-none"
        />
        <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" value={website} onChange={(e) => setWebsite(e.target.value)} className="hidden" />
        <button type="submit" disabled={join.isPending} className="pressable inline-flex h-12 items-center justify-center gap-2 rounded-full bg-accent px-6 text-base font-semibold text-accent-contrast shadow-card hover:bg-accent-hover disabled:opacity-60">
          {join.isPending ? 'Joining…' : 'Join the waitlist'}
        </button>
      </div>
      {problem && <p role="alert" className="mt-2 text-sm text-danger">{problem}</p>}
    </form>
  )
}

function CtaButtons({ className = '', id }: { className?: string; id?: string }) {
  const { session } = useAuth()
  const { data: seats } = useSeats()
  const full = !!seats?.configured && !seats.open && !session
  const few = !!seats?.configured && seats.open
  return (
    <div id={id} className={`flex scroll-mt-24 flex-col gap-3 ${className.includes('justify-center') ? 'items-center' : 'items-start'} ${className}`}>
      {full ? (
        <>
          <p className="text-[0.9375rem] font-medium text-text">All free spots are taken. Leave your email and we will tell you when one opens.</p>
          <WaitlistForm />
        </>
      ) : (
        <div className={`flex flex-wrap items-center gap-3 ${className.includes('justify-center') ? 'justify-center' : ''}`}>
          <Link to={session ? '/' : START} onClick={() => track('cta')} className="pressable inline-flex h-12 items-center gap-2 rounded-full bg-accent px-6 text-base font-semibold text-accent-contrast shadow-card hover:bg-accent-hover">
            {session ? 'Open MyConfía' : 'Try it free'} <ArrowRight size={18} strokeWidth={2.4} />
          </Link>
          <a href={LINKEDIN} target="_blank" rel="noopener noreferrer" className="pressable inline-flex h-12 items-center gap-2 rounded-full border border-border-strong bg-bg-card px-5 text-base font-medium text-text">
            <span className="text-[#0a66c2]"><LinkedInIcon /></span> Follow on LinkedIn
          </a>
        </div>
      )}
      {few && !session && (
        <p className="inline-flex items-center gap-2 text-sm font-semibold text-accent">
          <span className="h-2 w-2 animate-pulse rounded-full bg-accent" /> Limited free spots
        </p>
      )}
    </div>
  )
}

function NavStart() {
  const { data: seats } = useSeats()
  const full = !!seats?.configured && !seats.open
  return full ? (
    <button type="button" onClick={() => { track('cta'); jumpTo('join') }} className="pressable hidden h-10 items-center rounded-full bg-accent px-4 text-sm font-semibold text-accent-contrast sm:inline-flex">Join the waitlist</button>
  ) : (
    <Link to={START} onClick={() => track('cta')} className="pressable hidden h-10 items-center rounded-full bg-accent px-4 text-sm font-semibold text-accent-contrast sm:inline-flex">Try it free</Link>
  )
}

function useLandingTheme() {
  type T = 'light' | 'dark'
  const [theme, setTheme] = useState<T>(() => {
    try {
      const saved = localStorage.getItem('sb-theme')
      if (saved === 'light' || saved === 'dark') return saved
    } catch {
      // storage unavailable - follow the device
    }
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  })
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
    document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
      m.content = theme === 'dark' ? '#121213' : '#ffffff'
    })
  }, [theme])
  const toggle = () =>
    setTheme((t) => {
      const next: T = t === 'dark' ? 'light' : 'dark'
      try {
        localStorage.setItem('sb-theme', next) // the app reads the same key, so the choice follows you in
      } catch {
        // not remembered
      }
      return next
    })
  return { theme, toggle }
}

export default function LandingPage() {
  const { session, loading } = useAuth()
  useEffect(() => {
    if (!loading && !session) track('landing')
  }, [loading, session])
  const { theme, toggle } = useLandingTheme()
  return (
    <div className="h-dvh overflow-y-auto bg-bg text-text" style={{ scrollBehavior: 'smooth' }}>
      {/* Navigation */}
      <header className="sticky top-0 z-30 border-b border-border bg-bg/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-5">
          <Link to="/" className="flex items-center gap-2 text-[1.0625rem] font-semibold tracking-tight">
            <ConfiaLogo size={26} className="text-text" /> MyConfía
          </Link>
          <nav className="ml-auto flex items-center gap-1 sm:gap-2">
            <a href="#how" onClick={(e) => { e.preventDefault(); jumpTo('how') }} className="pressable hidden rounded-full px-3 py-2 text-sm font-medium text-text-muted sm:block">How it works</a>
            <button
              type="button"
              onClick={toggle}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
              className="pressable flex h-10 w-10 items-center justify-center rounded-full text-text-muted"
            >
              {theme === 'dark' ? <Sun size={19} strokeWidth={2} /> : <Moon size={19} strokeWidth={2} />}
            </button>
            <a href={LINKEDIN} target="_blank" rel="noopener noreferrer" aria-label="MyConfía on LinkedIn" className="pressable flex h-10 w-10 items-center justify-center rounded-full text-[#0a66c2]">
              <LinkedInIcon size={20} />
            </a>
            {session ? (
              <Link to="/" className="pressable inline-flex h-10 items-center rounded-full bg-accent px-4 text-sm font-semibold text-accent-contrast">Open MyConfía</Link>
            ) : (
              <>
                <Link to="/login" className="pressable rounded-full px-3 py-2 text-sm font-medium text-text">Sign in</Link>
                <NavStart />
              </>
            )}
          </nav>
        </div>
      </header>

      {/* Hero */}
      <section className="relative overflow-hidden">
        <div aria-hidden="true" className="pointer-events-none absolute -right-40 -top-40 h-[34rem] w-[34rem] rounded-full bg-accent-soft blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-52 -left-40 h-[30rem] w-[30rem] rounded-full bg-brand-soft blur-3xl" />
        <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-5 pb-16 pt-12 lg:grid-cols-[1.1fr_0.9fr] lg:pb-24 lg:pt-20">
          <div className="min-w-0">
            <span className="mb-5 inline-flex items-center gap-1.5 rounded-full border border-border-strong bg-bg-card px-3 py-1 text-xs font-semibold uppercase tracking-[0.12em] text-brand-ink">
              <Sparkles size={13} strokeWidth={2.4} /> A memory you can talk to
            </span>
            <h1 className="text-[2.75rem] font-semibold leading-[1.02] tracking-[-0.035em] sm:text-6xl lg:text-[4.5rem]" style={{ textWrap: 'balance' }}>
              Say it once.
              <br />
              <span className="text-accent">Confía remembers it.</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-relaxed text-text-muted sm:text-xl">
              Talk or type about your day, a meeting or a half-formed idea. MyConfía files it in the right place, pulls out the
              to-dos, decisions and deadlines, and answers when you ask - from your own notes only.
            </p>
            <CtaButtons className="mt-8" />
          </div>

          <div className="relative flex justify-center lg:justify-end">
            <div className="relative">
              <Phone label="MyConfía filing a spoken note into a space, as a to-do and a note" scale={1}>
                <CaptureDemo />
              </Phone>
            </div>
          </div>
        </div>
        <a
          href="#sort"
          onClick={(e) => {
            e.preventDefault()
            jumpTo('sort')
          }}
          className="pressable relative z-10 mx-auto -mt-6 mb-8 flex w-fit flex-col items-center gap-1 px-6 py-2 text-sm font-medium text-text-muted lg:-mt-10"
        >
          Watch it sort a messy Monday
          <ChevronDown size={20} strokeWidth={2.2} className="animate-bounce text-accent" />
        </a>
      </section>

      {/* Try it, before signing up */}
      <TryBox />

      {/* A messy head, sorted */}
      <section id="sort" className="scroll-mt-14 border-y border-border bg-bg-elevated">
        <div className="mx-auto max-w-6xl px-5 py-16 lg:py-24">
          <Reveal>
            <p className="mb-3 text-xs font-semibold uppercase tracking-[0.14em] text-accent">Sound familiar?</p>
            <h2 className="max-w-3xl text-3xl font-semibold leading-tight tracking-[-0.025em] sm:text-5xl" style={{ textWrap: 'balance' }}>
              Everything arrives at once. Nothing arrives in order.
            </h2>
            <p className="mt-4 max-w-2xl text-lg leading-relaxed text-text-muted">
              A meeting moves. A bill is due. Mom needs a call. You cannot file it all, so you stop trusting yourself to remember. Watch what happens when you just say it.
            </p>
          </Reveal>
          <div className="mt-10">
            <SortStage />
          </div>
        </div>
      </section>

      {/* Screens */}
      <section id="how" className="scroll-mt-14 border-t border-border bg-bg-elevated">
        <div className="mx-auto max-w-6xl px-5 py-16 lg:py-24">
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.14em] text-accent">How it works</p>
          <h2 className="max-w-3xl text-3xl font-semibold leading-tight tracking-[-0.025em] sm:text-5xl" style={{ textWrap: 'balance' }}>
            Follow one message through the app.
          </h2>

          <HowItWorks steps={STEPS} />
        </div>
      </section>

      {/* Ask it anything */}
      <section className="mx-auto max-w-6xl px-5 py-16 lg:py-24">
        <Reveal>
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.14em] text-accent">Ask it anything you have said</p>
          <h2 className="mb-10 max-w-3xl text-3xl font-semibold leading-tight tracking-[-0.025em] sm:text-5xl" style={{ textWrap: 'balance' }}>
            Stop searching. Just ask.
          </h2>
        </Reveal>
        <AskStage />
      </section>

      {/* What makes it feel different */}
      <section className="border-y border-border bg-bg-elevated">
        <div className="mx-auto max-w-6xl px-5 py-16 lg:py-24">
          <Reveal>
            <p className="mb-3 text-xs font-semibold uppercase tracking-[0.14em] text-accent">What it feels like</p>
            <h2 className="mb-10 max-w-3xl text-3xl font-semibold leading-tight tracking-[-0.025em] sm:text-5xl" style={{ textWrap: 'balance' }}>
              Less admin. More of your day.
            </h2>
          </Reveal>
          <FeatureTiles />
        </div>
      </section>

      {/* Who it is for */}
      <section className="mx-auto max-w-6xl px-5 py-16 lg:py-24">
        <Reveal>
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.14em] text-accent">Made for people who think out loud</p>
          <h2 className="mb-10 max-w-3xl text-3xl font-semibold leading-tight tracking-[-0.025em] sm:text-5xl" style={{ textWrap: 'balance' }}>
            If your best thoughts never wait for a keyboard.
          </h2>
        </Reveal>
        <Moments />
      </section>

      {/* Final call */}
      <section className="relative overflow-hidden">
        <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-0 h-80 w-[48rem] -translate-x-1/2 rounded-full bg-accent-soft blur-3xl" />
        <div className="relative mx-auto flex max-w-3xl flex-col items-center px-5 py-20 text-center lg:py-28">
          <BookMarked size={30} strokeWidth={1.8} className="mb-5 text-brand-ink" />
          <h2 className="text-4xl font-semibold leading-tight tracking-[-0.03em] sm:text-6xl" style={{ textWrap: 'balance' }}>
            Your next thought deserves better than a sticky note.
          </h2>
          <p className="mt-4 max-w-lg text-lg text-text-muted">Say the first thing on your mind. Watch where it goes. Free to start, nothing to download: add it to your home screen and it opens like an app.</p>
          <CtaButtons id="join" className="mt-8 justify-center" />
        </div>
      </section>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-5 py-8 text-sm text-text-muted">
          <span className="flex items-center gap-2 font-semibold text-text"><ConfiaLogo size={20} className="text-text" /> MyConfía</span>
          <Link to="/pricing" className="hover:text-text">Pricing</Link>
          <Link to="/privacy" className="hover:text-text">Privacy</Link>
          <Link to="/refunds" className="hover:text-text">Refunds</Link>
          <Link to="/contact" className="hover:text-text">Contact</Link>
          <Link to="/account-deletion" className="hover:text-text">Delete your account</Link>
          <a href={LINKEDIN} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 hover:text-text"><LinkedInIcon size={15} /> LinkedIn</a>
          <Link to={session ? '/' : '/login'} className="ml-auto font-medium text-text">{session ? 'Open MyConfía' : 'Sign in'}</Link>
        </div>
      </footer>
    </div>
  )
}
