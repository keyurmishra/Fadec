import { GraduationCap, LogOut, Menu, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router'

import { Button, IconButton } from '../../components/Button'
import { Logo } from '../../components/Logo'
import { Skeleton } from '../../components/ui'
import { useToast } from '../../components/Toast'
import { cx } from '../../lib/cx'
import type { TeacherIdentityDTO } from '../../contracts/teaching'
import { signOut } from '../../lib/auth-api'
import { teacherApi } from '../../lib/teacher-api'
import { useFocusTrap } from '../../lib/useFocusTrap'
import { TEACHER_NAV } from '../nav'

/*
  The teaching studio shell: a fixed rail on large screens, a drawer below it,
  and a top bar that carries the signed-in teacher. Marketing chrome (Header,
  Footer) is not rendered under /teach.

  The guard asks the Worker who the teacher is (GET /api/teacher/me) and
  renders from that answer: there is no browser copy of the session. It is a
  convenience redirect; every /api/teacher request is re-authorised from the
  session cookie anyway.
*/
const TeacherContext = createContext<TeacherIdentityDTO | null>(null)

/** The signed-in teacher, available to every page under the shell. */
export function useTeacherIdentity(): TeacherIdentityDTO {
  const teacher = useContext(TeacherContext)
  if (!teacher) throw new Error('useTeacherIdentity must be used inside RequireTeacher')
  return teacher
}

type Gate = { status: 'pending' } | { status: 'ready'; teacher: TeacherIdentityDTO } | { status: 'signed-out' }

export function RequireTeacher({ children }: { children: ReactNode }) {
  const [gate, setGate] = useState<Gate>({ status: 'pending' })

  useEffect(() => {
    let cancelled = false
    teacherApi.get<TeacherIdentityDTO>('/api/teacher/me').then((res) => {
      if (cancelled) return
      setGate(res.ok ? { status: 'ready', teacher: res.data } : { status: 'signed-out' })
    })
    return () => {
      cancelled = true
    }
  }, [])

  if (gate.status === 'signed-out') return <Navigate to="/teach/signin" replace />

  if (gate.status === 'pending') {
    return (
      <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-3 px-5 py-10 md:px-8" role="status" aria-label="Checking your teaching session">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-40" />
      </div>
    )
  }

  return <TeacherContext.Provider value={gate.teacher}>{children}</TeacherContext.Provider>
}

export function TeacherShell() {
  const teacher = useTeacherIdentity()
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  useEffect(() => setOpen(false), [pathname])

  return (
    <div className="min-h-screen bg-bg">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[264px] flex-col border-r border-line bg-surface lg:flex">
        <SidebarContent teacher={teacher} />
      </aside>

      <div className="lg:pl-[264px]">
        <TopBar teacher={teacher} onMenu={() => setOpen(true)} />
        <div className="mx-auto w-full max-w-[1240px] px-5 py-8 md:px-8 md:py-10">
          <Outlet />
        </div>
      </div>

      <AnimatePresence>{open && <MobileDrawer teacher={teacher} onClose={() => setOpen(false)} />}</AnimatePresence>
    </div>
  )
}

function SidebarContent({ teacher, onNavigate }: { teacher: TeacherIdentityDTO; onNavigate?: () => void }) {
  return (
    <>
      <div className="flex h-20 shrink-0 items-center border-b border-line px-5">
        <Logo />
      </div>
      <div className="flex items-center gap-2 border-b border-line px-5 py-3">
        <NavLink
          to="/teach/overview"
          onClick={onNavigate}
          className="inline-flex items-center gap-1.5 border border-line bg-surface-2 px-2 py-1 text-[10px] font-semibold tracking-[0.14em] text-muted uppercase transition-colors hover:border-line-strong hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-deep"
        >
          <GraduationCap className="size-3 text-amber-ink" aria-hidden />
          Teaching studio
        </NavLink>
      </div>

      <nav aria-label="Teaching sections" className="flex-1 overflow-y-auto py-3">
        <ul className="flex flex-col gap-0.5 px-2">
          {TEACHER_NAV.map((item) => (
            <li key={item.to}>
              <NavLink
                to={item.to}
                onClick={onNavigate}
                className={({ isActive }) =>
                  cx(
                    'group relative flex min-h-11 items-center gap-3 rounded-[2px] px-3 text-[13.5px] transition-colors',
                    isActive ? 'bg-surface-2 font-semibold text-fg' : 'text-muted hover:bg-surface-2 hover:text-fg',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <span className={cx('absolute inset-y-1.5 left-0 w-0.5', isActive ? 'bg-amber-deep' : 'bg-transparent')} aria-hidden />
                    <item.icon className={cx('size-[17px] shrink-0', isActive ? 'text-fg' : 'text-muted group-hover:text-fg')} aria-hidden />
                    <span className="truncate">{item.label}</span>
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <div className="mt-auto border-t border-line px-5 py-4">
        <p className="text-[12px] text-muted">{teacher.department}</p>
        <p className="truncate text-[13px] font-medium">{teacher.name}</p>
      </div>
    </>
  )
}

function TopBar({ teacher, onMenu }: { teacher: TeacherIdentityDTO; onMenu: () => void }) {
  const toast = useToast()
  const navigate = useNavigate()
  const [leaving, setLeaving] = useState(false)

  async function leave() {
    setLeaving(true)
    await signOut()
    setLeaving(false)
    toast('Signed out of the teaching studio')
    navigate('/teach/signin')
  }

  const initials = teacher.name
    .replace(/^(Capt|Dr|Prof)\.?\s+/i, '')
    .split(' ')
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase()

  return (
    <header className="sticky top-0 z-20 border-b border-line bg-bg">
      <div className="mx-auto flex h-16 w-full max-w-[1240px] items-center justify-between gap-3 px-5 md:px-8">
        <div className="flex min-w-0 items-center gap-2">
          <IconButton aria-label="Open teaching menu" onClick={onMenu} className="lg:hidden">
            <Menu className="size-5" aria-hidden />
          </IconButton>
          <span className="hidden text-[11px] font-semibold tracking-[0.16em] text-muted uppercase sm:inline">FADEC · Teaching</span>
        </div>
        <div className="flex items-center gap-2">
          <Link to="/account" className="hidden max-w-[220px] truncate text-[13px] text-muted hover:text-fg md:inline">
            {teacher.name}
          </Link>
          <span aria-hidden className="flex size-9 items-center justify-center rounded-full border border-line bg-surface-2 text-[11.5px] font-semibold tracking-[0.04em]">
            {initials}
          </span>
          <Button variant="ghost" size="sm" icon={<LogOut className="size-4" aria-hidden />} loading={leaving} onClick={leave}>
            Sign out
          </Button>
        </div>
      </div>
    </header>
  )
}

function MobileDrawer({ teacher, onClose }: { teacher: TeacherIdentityDTO; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(ref, true, onClose)
  return (
    <div className="fixed inset-0 z-[70] lg:hidden">
      <motion.div className="absolute inset-0 bg-[rgb(15_33_55/0.45)]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} aria-hidden />
      <motion.div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Teaching menu"
        tabIndex={-1}
        initial={{ x: '-100%' }}
        animate={{ x: 0 }}
        exit={{ x: '-100%' }}
        transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
        className="absolute inset-y-0 left-0 flex w-[min(320px,88vw)] flex-col border-r border-line bg-surface focus:outline-none"
      >
        <div className="absolute top-3 right-3 z-10">
          <IconButton aria-label="Close menu" onClick={onClose}>
            <X className="size-5" aria-hidden />
          </IconButton>
        </div>
        <SidebarContent teacher={teacher} onNavigate={onClose} />
      </motion.div>
    </div>
  )
}

