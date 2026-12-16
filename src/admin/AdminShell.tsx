import { LogOut, UserRound } from 'lucide-react'
import { useState } from 'react'
import { Link, NavLink, Outlet, useNavigate } from 'react-router'

import { useSession } from '../account/session'
import { Button } from '../components/Button'
import { Logo } from '../components/Logo'
import { useToast } from '../components/Toast'
import { cx } from '../lib/cx'
import { signOut, SIGN_IN } from '../lib/auth-api'

/*
  The academy admin workspace: applications from the website, courses and
  enrolment, announcements, accounts, and event and newsletter sign-ups. Further admin screens join this navigation as
  they are built.
*/
const NAV = [
  { to: '/admin/applications', label: 'Applications' },
  { to: '/admin/courses', label: 'Courses' },
  { to: '/admin/announcements', label: 'Announcements' },
  { to: '/admin/accounts', label: 'Accounts' },
  { to: '/admin/sign-ups', label: 'Sign-ups' },
  { to: '/admin/storage', label: 'Storage' },
  { to: '/admin/email', label: 'Email' },
] as const

export function AdminShell() {
  const { session } = useSession()
  const navigate = useNavigate()
  const toast = useToast()
  const [leaving, setLeaving] = useState(false)

  async function leave() {
    setLeaving(true)
    await signOut()
    toast('Signed out')
    navigate(SIGN_IN, { replace: true })
  }

  return (
    <div className="min-h-screen bg-bg">
      <header className="sticky top-0 z-20 border-b border-line bg-bg">
        <div className="mx-auto flex h-16 w-full max-w-[1100px] items-center justify-between gap-3 px-5 md:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <Logo />
            <span className="hidden text-[11px] font-semibold tracking-[0.16em] text-muted uppercase sm:inline">Academy admin</span>
          </div>
          <div className="flex items-center gap-2">
            <Link to="/account" className="hidden items-center gap-1.5 text-[12.5px] text-muted hover:text-fg md:inline-flex">
              <UserRound className="size-4" aria-hidden />
              {session.user.name}
            </Link>
            <Button variant="ghost" size="sm" icon={<LogOut className="size-4" aria-hidden />} loading={leaving} onClick={leave}>
              Sign out
            </Button>
          </div>
        </div>
        <nav aria-label="Admin sections" className="mx-auto w-full max-w-[1100px] px-5 md:px-8">
          <ul className="flex gap-1">
            {NAV.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  className={({ isActive }) =>
                    cx(
                      'relative inline-flex h-11 items-center px-3 text-[13.5px] font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-amber-deep',
                      isActive ? 'text-fg' : 'text-muted hover:text-fg',
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      {item.label}
                      {isActive && <span className="absolute inset-x-2 -bottom-px h-0.5 bg-amber-deep" aria-hidden />}
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <div className="mx-auto w-full max-w-[1100px] px-5 py-8 md:px-8 md:py-10">
        <Outlet />
      </div>
    </div>
  )
}
