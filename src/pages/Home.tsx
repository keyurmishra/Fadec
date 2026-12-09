import { ArrowRight, BookOpenCheck, ChevronLeft, ChevronRight, ClipboardCheck, Menu, MousePointerClick, Search, Send, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { lazy, Suspense, useRef, useState, type ComponentProps, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'

import { CARTOON_SUBJECTS, SUBJECT_PINS, SubjectArt } from '../components/cartoon/subjects'
import { MODES, NAV, PROGRAMMES } from '../content'
import { useStore } from '../lib/store'
import { useDocumentTitle } from '../lib/useDocumentTitle'

/*
  The public home page in the cartoon style: a spinning low-poly Earth with the
  five ground-school subjects pinned to it, a course finder, and bright,
  rounded sections below. Everything links to pages that exist.
*/

const INK = '#1b2559'

// three.js is large, so the globe loads on its own and the rest of the app stays light.
const LazyGlobe = lazy(() => import('../components/cartoon/CartoonGlobe').then((m) => ({ default: m.CartoonGlobe })))
function CartoonGlobe(props: ComponentProps<typeof LazyGlobe>) {
  return (
    <Suspense fallback={<div className={props.className} aria-hidden />}>
      <LazyGlobe {...props} />
    </Suspense>
  )
}

function CartoonMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" className={className} aria-hidden>
      <circle cx="20" cy="20" r="19" fill="#fff" />
      <path d="M9 22.5 31 12l-6 17-4.6-5.4L15 27l1.4-5.8Z" fill="#4f63e6" />
      <path d="M20.4 23.6 31 12 16.4 21.2Z" fill="#ffb020" />
    </svg>
  )
}

function Nav() {
  const [open, setOpen] = useState(false)
  const { student } = useStore()
  return (
    <header className="relative z-30">
      <div className="mx-auto flex h-20 max-w-[1240px] items-center justify-between gap-6 px-5 md:px-8">
        <Link to="/" className="flex items-center gap-2.5 text-white" aria-label="FADEC home">
          <CartoonMark className="size-9 drop-shadow-[0_4px_10px_rgb(20_30_90/0.3)]" />
          <span className="font-fun text-[26px] leading-none font-bold tracking-tight">FADEC</span>
        </Link>
        <nav aria-label="Sections" className="hidden lg:block">
          <ul className="flex items-center gap-1 rounded-full bg-white/12 p-1 backdrop-blur-sm">
            {NAV.map((n) => (
              <li key={n.to}>
                <Link
                  to={n.to}
                  className="inline-flex h-10 items-center rounded-full px-4 font-round text-[14px] font-bold text-white/90 transition-colors hover:bg-white hover:text-[#1b2559]"
                >
                  {n.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="flex items-center gap-2">
          <Link
            to="/dashboard"
            className="hidden h-11 items-center rounded-full px-4 font-round text-[14px] font-bold text-white hover:bg-white/15 sm:inline-flex"
          >
            {student ? 'My hub' : 'Log in'}
          </Link>
          <Link
            to="/apply"
            className="hidden h-11 items-center rounded-full bg-[#ffd84d] px-5 font-round text-[14px] font-extrabold text-[#1b2559] shadow-[0_6px_0_#d9a91f] transition-transform hover:-translate-y-0.5 active:translate-y-0.5 active:shadow-[0_2px_0_#d9a91f] sm:inline-flex"
          >
            Apply now
          </Link>
          <button
            type="button"
            className="inline-flex size-11 items-center justify-center rounded-full bg-white/15 text-white lg:hidden"
            aria-label={open ? 'Close menu' : 'Open menu'}
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            {open ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>
      </div>
      <AnimatePresence>
        {open && (
          <motion.nav
            aria-label="Sections"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="absolute inset-x-4 top-20 rounded-3xl bg-white p-3 shadow-[0_20px_50px_rgb(20_30_90/0.35)] lg:hidden"
          >
            {[...NAV, { label: 'Log in', to: '/dashboard' }, { label: 'Apply now', to: '/apply' }].map((n) => (
              <Link
                key={n.to + n.label}
                to={n.to}
                onClick={() => setOpen(false)}
                className="block rounded-2xl px-4 py-3 font-round text-[16px] font-bold text-[#1b2559] hover:bg-[#eef1ff]"
              >
                {n.label}
              </Link>
            ))}
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  )
}

function FieldShell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-1.5">
      <span className="px-1 font-round text-[12px] font-extrabold text-[#1b2559]">{label}</span>
      {children}
    </label>
  )
}

const selectCls =
  'h-12 w-full min-w-0 cursor-pointer appearance-none rounded-2xl border-2 border-[#e3e7fb] bg-[#f5f7ff] px-3.5 font-round text-[14px] font-bold text-[#1b2559] outline-none transition-colors focus:border-[#4f63e6] focus:bg-white'

function Finder({ subject, setSubject }: { subject: string; setSubject: (id: string) => void }) {
  const navigate = useNavigate()
  const [programme, setProgramme] = useState('')
  const [mode, setMode] = useState('')
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    navigate(programme ? `/programmes/${programme}` : '/programmes')
  }
  return (
    <form
      onSubmit={onSubmit}
      className="relative z-10 mt-8 flex flex-col gap-3 rounded-[28px] bg-white p-4 shadow-[0_24px_60px_rgb(20_30_90/0.35)] sm:flex-row sm:items-end md:p-5"
      aria-label="Find a course"
    >
      <FieldShell label="Subject">
        <select className={selectCls} value={subject} onChange={(e) => setSubject(e.target.value)}>
          {CARTOON_SUBJECTS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </FieldShell>
      <FieldShell label="Course">
        <select className={selectCls} value={programme} onChange={(e) => setProgramme(e.target.value)}>
          <option value="">All courses</option>
          {PROGRAMMES.filter((p) => !mode || p.mode === mode).map((p) => (
            <option key={p.slug} value={p.slug}>
              {p.title}
            </option>
          ))}
        </select>
      </FieldShell>
      <FieldShell label="Format">
        <select className={selectCls} value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="">Any</option>
          {MODES.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </FieldShell>
      <button
        type="submit"
        className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-2xl bg-[#4f63e6] px-5 font-round text-[15px] font-extrabold text-white shadow-[0_5px_0_#3445b8] transition-transform hover:-translate-y-0.5 active:translate-y-0.5 active:shadow-[0_2px_0_#3445b8]"
      >
        <Search className="size-[18px]" aria-hidden />
        <span>Find</span>
      </button>
    </form>
  )
}

function Hero() {
  const [subject, setSubject] = useState(CARTOON_SUBJECTS[0].id)
  const active = CARTOON_SUBJECTS.find((s) => s.id === subject)!
  return (
    <section
      aria-labelledby="hero-title"
      className="relative overflow-hidden bg-[#4f63e6] pb-16 md:pb-24"
      style={{
        backgroundImage:
          'radial-gradient(circle at 78% 42%, rgb(140 160 255 / 0.55), transparent 42%), radial-gradient(circle at 10% 0%, rgb(120 140 255 / 0.5), transparent 40%)',
      }}
    >
      <Nav />
      <div className="mx-auto grid max-w-[1240px] items-center gap-6 px-5 pt-6 md:px-8 lg:grid-cols-[1fr_1.05fr] lg:pt-10">
        <div className="relative z-10 max-w-[560px]">
          <motion.span
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3.5 py-1.5 font-round text-[13px] font-extrabold text-white"
          >
            <span className="size-2 rounded-full bg-[#9be15d]" aria-hidden />
            Ground school for future pilots
          </motion.span>
          <motion.h1
            id="hero-title"
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.08, type: 'spring', stiffness: 120, damping: 16 }}
            className="mt-5 font-fun text-[48px] leading-[1.02] font-bold tracking-tight text-white sm:text-[64px] lg:text-[80px]"
          >
            Find your
            <br />
            <span className="text-[#ffd84d]">flight path</span>
          </motion.h1>
          <motion.p
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.16 }}
            className="mt-5 max-w-[46ch] font-round text-[17px] leading-relaxed font-semibold text-white/85"
          >
            Learn the theory every pilot needs, from clouds to charts to clearances, with live classes, assignments
            and quizzes in one place.
          </motion.p>
          <Finder subject={subject} setSubject={setSubject} />
          <AnimatePresence mode="wait">
            <motion.p
              key={active.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="mt-4 flex items-start gap-2 px-1 font-round text-[14px] font-semibold text-white/90"
            >
              <span className="mt-1.5 size-2.5 shrink-0 rounded-full" style={{ background: active.color }} aria-hidden />
              <span>
                <b className="font-extrabold text-white">{active.name}:</b> {active.blurb}
              </span>
            </motion.p>
          </AnimatePresence>
        </div>

        <motion.div
          initial={{ opacity: 0, scale: 0.85 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ type: 'spring', stiffness: 70, damping: 14, delay: 0.1 }}
          className="relative -mx-5 lg:-mr-24 lg:ml-0"
        >
          <CartoonGlobe
            pins={SUBJECT_PINS}
            focusId={subject}
            onPinClick={setSubject}
            className="aspect-square w-full"
          />
          <p className="pointer-events-none absolute bottom-2 left-1/2 hidden -translate-x-1/2 items-center gap-1.5 rounded-full bg-[#1b2559]/40 px-3 py-1 font-round text-[12px] font-bold text-white/90 md:inline-flex">
            <MousePointerClick className="size-3.5" aria-hidden /> Drag the globe or tap a subject
          </p>
        </motion.div>
      </div>

      {/* A soft hill at the bottom of the sky */}
      <svg viewBox="0 0 1440 80" preserveAspectRatio="none" className="absolute inset-x-0 bottom-0 h-12 w-full md:h-20" aria-hidden>
        <path d="M0 80V40c180-30 360-40 540-20s360 40 540 10 300-40 360-30v80Z" fill="#2f3db5" />
      </svg>
    </section>
  )
}

function SubjectOrbit() {
  const [active, setActive] = useState(CARTOON_SUBJECTS[1].id)
  const rowRef = useRef<HTMLUListElement>(null)
  const scroll = (dir: number) => rowRef.current?.scrollBy({ left: dir * 280, behavior: 'smooth' })
  const current = CARTOON_SUBJECTS.find((s) => s.id === active)!

  return (
    <section aria-labelledby="subjects-title" className="relative overflow-hidden bg-[#2f3db5] py-16 text-white md:py-24">
      <div className="mx-auto grid max-w-[1240px] items-center gap-10 px-5 md:px-8 lg:grid-cols-[1.1fr_0.9fr]">
        <div className="min-w-0">
          <span className="font-round text-[13px] font-extrabold tracking-wide text-[#9be15d] uppercase">Five subjects, one sky</span>
          <h2 id="subjects-title" className="mt-3 font-fun text-[38px] leading-[1.05] font-bold tracking-tight md:text-[52px]">
            Every subject is a stop on your route
          </h2>
          <AnimatePresence mode="wait">
            <motion.div
              key={current.id}
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 12 }}
              className="mt-5 max-w-[52ch]"
            >
              <p className="font-fun text-[24px] font-semibold" style={{ color: current.color }}>
                {current.name}
              </p>
              <p className="mt-1 font-round text-[16px] leading-relaxed font-semibold text-white/80">{current.blurb}</p>
            </motion.div>
          </AnimatePresence>

          <div className="mt-8 flex items-center justify-between gap-3">
            <p className="font-round text-[13px] font-bold text-white/60">Pick a subject card</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => scroll(-1)} aria-label="Scroll subjects left" className="inline-flex size-10 items-center justify-center rounded-full bg-white/15 hover:bg-white hover:text-[#2f3db5]">
                <ChevronLeft className="size-5" />
              </button>
              <button type="button" onClick={() => scroll(1)} aria-label="Scroll subjects right" className="inline-flex size-10 items-center justify-center rounded-full bg-white/15 hover:bg-white hover:text-[#2f3db5]">
                <ChevronRight className="size-5" />
              </button>
            </div>
          </div>
          <ul ref={rowRef} className="no-scrollbar -mx-5 mt-4 flex snap-x gap-4 overflow-x-auto px-5 pb-4">
            {CARTOON_SUBJECTS.map((s, i) => (
              <motion.li
                key={s.id}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: '-60px' }}
                transition={{ delay: i * 0.06, type: 'spring', stiffness: 140, damping: 16 }}
                className="w-[220px] shrink-0 snap-start"
              >
                <button
                  type="button"
                  onClick={() => setActive(s.id)}
                  aria-pressed={active === s.id}
                  className={`group flex w-full flex-col gap-3 rounded-[24px] bg-white p-3 text-left text-[#1b2559] transition-transform hover:-translate-y-1.5 ${
                    active === s.id ? 'ring-4' : ''
                  }`}
                  style={{ ['--tw-ring-color' as string]: s.color, boxShadow: `0 8px 0 ${s.color}` }}
                >
                  <SubjectArt id={s.id} className="aspect-[16/11] w-full" />
                  <span className="px-1 pb-1">
                    <span className="block font-fun text-[18px] leading-tight font-semibold">{s.name}</span>
                    <span className="mt-1 block font-round text-[12.5px] leading-snug font-semibold text-[#5a6390]">{s.blurb}</span>
                  </span>
                </button>
              </motion.li>
            ))}
          </ul>
        </div>

        <div className="relative mx-auto aspect-square w-full max-w-[520px]">
          {[1, 0.8, 0.6].map((s, i) => (
            <div
              key={s}
              className="absolute inset-0 m-auto rounded-full"
              style={{ width: `${s * 100}%`, height: `${s * 100}%`, background: ['#3546c4', '#2b39a8', '#23308f'][i] }}
              aria-hidden
            />
          ))}
          <CartoonGlobe pins={SUBJECT_PINS} focusId={active} onPinClick={setActive} compact className="absolute inset-0" />
        </div>
      </div>
    </section>
  )
}

const STEPS = [
  {
    icon: Send,
    title: 'Apply online',
    body: 'Tell us which course you want and when. The academy reviews every application and creates your account.',
    color: '#ffb020',
    bg: '#fff3d6',
  },
  {
    icon: BookOpenCheck,
    title: 'Learn with your cohort',
    body: 'Your instructor organises each subject into topics, lessons and lectures, and publishes them as you go.',
    color: '#4f63e6',
    bg: '#e8ebff',
  },
  {
    icon: ClipboardCheck,
    title: 'Practise and get marked',
    body: 'Hand in assignments, try quizzes, and get your marks and feedback back from your instructor.',
    color: '#34d399',
    bg: '#dcfaee',
  },
]

function Cloud({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg viewBox="0 0 120 50" className={className} style={style} aria-hidden>
      <path d="M18 46a16 16 0 0 1 6-30 22 22 0 0 1 40-6 18 18 0 0 1 32 10 14 14 0 0 1 6 26Z" fill="#fff" />
    </svg>
  )
}

function HowItWorks() {
  return (
    <section aria-labelledby="how-title" className="relative overflow-hidden bg-[#eaf1ff] py-16 md:py-24">
      <Cloud className="cloud-drift absolute top-10 left-0 w-40 opacity-90" style={{ animationDuration: '48s' }} />
      <Cloud className="cloud-drift absolute top-48 left-0 w-28 opacity-80" style={{ animationDuration: '62s', animationDelay: '-20s' }} />
      <Cloud className="cloud-drift absolute bottom-10 left-0 w-52 opacity-70" style={{ animationDuration: '75s', animationDelay: '-40s' }} />
      <div className="relative mx-auto max-w-[1240px] px-5 md:px-8">
        <div className="mx-auto max-w-[640px] text-center">
          <span className="font-round text-[13px] font-extrabold tracking-wide text-[#4f63e6] uppercase">How it works</span>
          <h2 id="how-title" className="mt-3 font-fun text-[38px] leading-[1.05] font-bold tracking-tight text-[#1b2559] md:text-[52px]">
            Three steps to the flight deck
          </h2>
        </div>
        <ol className="mt-12 grid gap-6 md:grid-cols-3">
          {STEPS.map((s, i) => (
            <motion.li
              key={s.title}
              initial={{ opacity: 0, y: 30, rotate: -2 }}
              whileInView={{ opacity: 1, y: 0, rotate: 0 }}
              viewport={{ once: true, margin: '-80px' }}
              transition={{ delay: i * 0.1, type: 'spring', stiffness: 120, damping: 14 }}
              className="relative rounded-[28px] bg-white p-7 shadow-[0_14px_40px_rgb(40_60_160/0.12)]"
            >
              <span
                className="bob absolute -top-5 right-6 inline-flex size-12 items-center justify-center rounded-2xl font-fun text-[22px] font-bold text-white"
                style={{ background: s.color, boxShadow: `0 5px 0 ${s.color}88`, animationDelay: `${i * 0.4}s` }}
              >
                {i + 1}
              </span>
              <span className="inline-flex size-16 items-center justify-center rounded-[20px]" style={{ background: s.bg, color: s.color }}>
                <s.icon className="size-8" strokeWidth={2.2} aria-hidden />
              </span>
              <h3 className="mt-5 font-fun text-[24px] font-semibold text-[#1b2559]">{s.title}</h3>
              <p className="mt-2 font-round text-[15px] leading-relaxed font-semibold text-[#5a6390]">{s.body}</p>
            </motion.li>
          ))}
        </ol>
      </div>
    </section>
  )
}

const CARD_TONES = ['#4f63e6', '#ffb020', '#ff6b6b', '#34d399', '#a78bfa', '#38bdf8']

function Courses() {
  const list = PROGRAMMES.slice(0, 6)
  return (
    <section aria-labelledby="courses-title" className="bg-white py-16 md:py-24">
      <div className="mx-auto max-w-[1240px] px-5 md:px-8">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <span className="font-round text-[13px] font-extrabold tracking-wide text-[#ff6b6b] uppercase">Courses</span>
            <h2 id="courses-title" className="mt-3 font-fun text-[38px] leading-[1.05] font-bold tracking-tight text-[#1b2559] md:text-[52px]">
              Pick your next cohort
            </h2>
          </div>
          <Link to="/programmes" className="inline-flex h-12 items-center gap-2 rounded-full bg-[#1b2559] px-5 font-round text-[15px] font-extrabold text-white hover:bg-[#2a367a]">
            All courses <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
        <ul className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((p, i) => {
            const tone = CARD_TONES[i % CARD_TONES.length]
            const next = p.cohorts[0]
            return (
              <motion.li
                key={p.slug}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: '-60px' }}
                transition={{ delay: (i % 3) * 0.08 }}
              >
                <Link
                  to={`/programmes/${p.slug}`}
                  className="group flex h-full flex-col overflow-hidden rounded-[28px] border-2 border-[#e8ebfa] bg-white transition-transform hover:-translate-y-1.5"
                  style={{ boxShadow: `0 8px 0 ${tone}` }}
                >
                  <div className="relative h-28 overflow-hidden" style={{ background: tone }}>
                    <Cloud className="absolute top-4 left-6 w-20 opacity-90 transition-transform duration-700 group-hover:translate-x-6" />
                    <Cloud className="absolute top-12 right-8 w-14 opacity-70 transition-transform duration-700 group-hover:-translate-x-4" />
                    <svg viewBox="0 0 64 32" className="absolute right-5 bottom-3 w-16 transition-transform duration-500 group-hover:-translate-y-2 group-hover:translate-x-2" aria-hidden>
                      <path d="M2 18 50 6c6-1 10 2 10 5s-4 5-10 5H30l-10 12h-6l4-12H8l-4 4H0l2-6Z" fill="#fff" />
                    </svg>
                    <span className="absolute bottom-3 left-4 rounded-full bg-white/90 px-3 py-1 font-round text-[12px] font-extrabold text-[#1b2559]">
                      {p.mode} · {p.duration}
                    </span>
                  </div>
                  <div className="flex flex-1 flex-col gap-2 p-5">
                    <h3 className="font-fun text-[21px] leading-tight font-semibold text-[#1b2559]">{p.title}</h3>
                    <p className="line-clamp-2 font-round text-[14px] leading-relaxed font-semibold text-[#5a6390]">{p.summary}</p>
                    <p className="mt-auto pt-2 font-round text-[13px] font-extrabold" style={{ color: tone }}>
                      {next ? `Next cohort: ${next.label}` : 'Dates to be announced'}
                    </p>
                  </div>
                </Link>
              </motion.li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}

function TakeOff() {
  return (
    <section aria-labelledby="cta-title" className="relative overflow-hidden bg-[#38bdf8] py-20 md:py-28" style={{ backgroundImage: 'linear-gradient(#5ec8fa, #8fdcff)' }}>
      <Cloud className="cloud-drift absolute top-8 left-0 w-44" style={{ animationDuration: '40s' }} />
      <Cloud className="cloud-drift absolute top-40 left-0 w-32 opacity-80" style={{ animationDuration: '55s', animationDelay: '-25s' }} />
      <div className="plane-across pointer-events-none absolute top-16 left-0" aria-hidden>
        <svg viewBox="0 0 64 32" className="w-24">
          <path d="M2 18 50 6c6-1 10 2 10 5s-4 5-10 5H30l-10 12h-6l4-12H8l-4 4H0l2-6Z" fill="#fff" />
          <path d="M30 16 20 28h-6l4-12Z" fill="#ff7a45" />
        </svg>
      </div>
      <svg viewBox="0 0 1440 120" preserveAspectRatio="none" className="absolute inset-x-0 bottom-0 h-20 w-full md:h-28" aria-hidden>
        <path d="M0 120V70c200-50 420-60 640-30s420 40 560 10 200-30 240-20v90Z" fill="#8fd14f" />
        <path d="M0 120V95c240-30 480-30 720-10s480 20 720-5v40Z" fill="#7cc242" />
      </svg>
      <div className="relative mx-auto max-w-[760px] px-5 text-center">
        <h2 id="cta-title" className="font-fun text-[42px] leading-[1.03] font-bold tracking-tight text-white drop-shadow-[0_4px_0_rgb(30_80_160/0.25)] md:text-[64px]">
          Ready for take-off?
        </h2>
        <p className="mx-auto mt-4 max-w-[44ch] font-round text-[17px] leading-relaxed font-bold text-white/95">
          Applications are reviewed by the academy. Once yours is accepted, we set up your student account.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3 pb-10">
          <Link
            to="/apply"
            className="inline-flex h-14 items-center gap-2 rounded-full bg-[#ffd84d] px-7 font-round text-[16px] font-extrabold text-[#1b2559] shadow-[0_6px_0_#d9a91f] transition-transform hover:-translate-y-0.5 active:translate-y-0.5"
          >
            Start my application <ArrowRight className="size-4" aria-hidden />
          </Link>
          <Link to="/events" className="inline-flex h-14 items-center rounded-full bg-white px-7 font-round text-[16px] font-extrabold text-[#1b2559] shadow-[0_6px_0_#b9dcf0] transition-transform hover:-translate-y-0.5">
            Book a taster briefing
          </Link>
        </div>
      </div>
    </section>
  )
}

export function Home() {
  useDocumentTitle()
  return (
    <div className="font-round" style={{ color: INK }}>
      <Hero />
      <SubjectOrbit />
      <HowItWorks />
      <Courses />
      <TakeOff />
    </div>
  )
}
