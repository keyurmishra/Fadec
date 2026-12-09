import type { GlobePin } from './CartoonGlobe'

/*
  The five ground-school subjects FADEC teaches, as the public site shows them.
  These are workflow samples chosen by the academy, not an official syllabus.
  Pin positions on the globe are decorative.
*/
export type CartoonSubject = {
  id: string
  name: string
  short: string
  blurb: string
  color: string
  soft: string
  lat: number
  lon: number
}

export const CARTOON_SUBJECTS: CartoonSubject[] = [
  {
    id: 'meteorology',
    name: 'Meteorology',
    short: 'Meteorology',
    blurb: 'Clouds, fronts, winds and the weather reports you read before every flight.',
    color: '#38bdf8',
    soft: '#e0f4ff',
    lat: 18,
    lon: 86,
  },
  {
    id: 'general-navigation',
    name: 'General Navigation',
    short: 'General Nav',
    blurb: 'Charts, headings, time and distance: finding your way with a map, a ruler and a clock.',
    color: '#ffb020',
    soft: '#fff3d6',
    lat: 44,
    lon: -32,
  },
  {
    id: 'radio-navigation',
    name: 'Radio Navigation',
    short: 'Radio Nav',
    blurb: 'VOR, NDB, DME and satellite navigation: steering by signals from the ground and from space.',
    color: '#ff6b6b',
    soft: '#ffe4e4',
    lat: 50,
    lon: 12,
  },
  {
    id: 'instrument-navigation',
    name: 'Instrument Navigation',
    short: 'Instrument Nav',
    blurb: 'Holds, approaches and departures flown by reference to the instruments alone.',
    color: '#a78bfa',
    soft: '#efe9ff',
    lat: 38,
    lon: -98,
  },
  {
    id: 'air-regulation',
    name: 'Air Regulation',
    short: 'Air Regulation',
    blurb: 'Rules of the air, airspace and the licences and documents that keep a flight legal.',
    color: '#34d399',
    soft: '#dcfaee',
    lat: -24,
    lon: 134,
  },
]

export const SUBJECT_PINS: GlobePin[] = CARTOON_SUBJECTS.map((s) => ({
  id: s.id,
  label: s.short,
  lat: s.lat,
  lon: s.lon,
  color: s.color,
}))

/** A small flat cartoon scene for each subject. Decorative. */
export function SubjectArt({ id, className }: { id: string; className?: string }) {
  const common = { viewBox: '0 0 160 110', className, 'aria-hidden': true as const }
  switch (id) {
    case 'meteorology':
      return (
        <svg {...common}>
          <rect width="160" height="110" rx="14" fill="#bfe8ff" />
          <circle cx="118" cy="32" r="16" fill="#ffd84d" />
          <g className="art-float">
            <path d="M30 62a14 14 0 0 1 26-8 12 12 0 0 1 22 6 10 10 0 0 1-2 20H36a12 12 0 0 1-6-18Z" fill="#fff" />
          </g>
          <g className="art-float-slow">
            <path d="M84 50a11 11 0 0 1 20-6 9 9 0 0 1 16 5 8 8 0 0 1-2 15H88a9 9 0 0 1-4-14Z" fill="#fff" />
          </g>
          <path d="M48 86l-4 10M60 86l-4 10M72 86l-4 10" stroke="#3b82f6" strokeWidth="4" strokeLinecap="round" />
          <path d="M100 70l-8 14h9l-5 12 13-17h-9l6-9Z" fill="#ffb020" />
        </svg>
      )
    case 'general-navigation':
      return (
        <svg {...common}>
          <rect width="160" height="110" rx="14" fill="#ffe7a8" />
          <path d="M22 24l36-8 36 8 44-8v70l-44 8-36-8-36 8Z" fill="#fff8e6" stroke="#f0b43c" strokeWidth="3" strokeLinejoin="round" />
          <path d="M58 16v70M94 24v70" stroke="#f0b43c" strokeWidth="3" />
          <path d="M36 70c14-10 26 4 40-8s30-6 46-22" stroke="#ff6b6b" strokeWidth="3.5" strokeDasharray="6 6" fill="none" strokeLinecap="round" />
          <circle cx="36" cy="70" r="5" fill="#ff6b6b" />
          <g className="art-spin" style={{ transformOrigin: '122px 40px' }}>
            <circle cx="122" cy="40" r="13" fill="#fff" stroke="#1b2559" strokeWidth="3" />
            <path d="M122 30l4 10-4 10-4-10Z" fill="#ff6b6b" />
          </g>
        </svg>
      )
    case 'radio-navigation':
      return (
        <svg {...common}>
          <rect width="160" height="110" rx="14" fill="#ffd6d6" />
          <path d="M70 96l10-54 10 54Z" fill="#fff" stroke="#1b2559" strokeWidth="3" strokeLinejoin="round" />
          <path d="M74 76h12M77 60h6" stroke="#1b2559" strokeWidth="3" />
          <circle cx="80" cy="38" r="6" fill="#ff6b6b" />
          <g className="art-pulse">
            <path d="M62 24a26 26 0 0 0 0 28M98 24a26 26 0 0 1 0 28" stroke="#ff6b6b" strokeWidth="4" fill="none" strokeLinecap="round" />
            <path d="M50 14a42 42 0 0 0 0 48M110 14a42 42 0 0 1 0 48" stroke="#ff9b9b" strokeWidth="4" fill="none" strokeLinecap="round" />
          </g>
          <rect x="20" y="96" width="120" height="6" rx="3" fill="#8fd14f" />
        </svg>
      )
    case 'instrument-navigation':
      return (
        <svg {...common}>
          <rect width="160" height="110" rx="14" fill="#e3d9ff" />
          <circle cx="80" cy="55" r="38" fill="#1b2559" />
          <clipPath id="ai-clip">
            <circle cx="80" cy="55" r="32" />
          </clipPath>
          <g clipPath="url(#ai-clip)">
            <g className="art-rock" style={{ transformOrigin: '80px 55px' }}>
              <rect x="30" y="10" width="100" height="46" fill="#38bdf8" />
              <rect x="30" y="56" width="100" height="50" fill="#c8814a" />
              <path d="M30 56h100" stroke="#fff" strokeWidth="2.5" />
            </g>
          </g>
          <path d="M58 56h14l8 6 8-6h14" stroke="#ffd84d" strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="80" cy="55" r="38" fill="none" stroke="#a78bfa" strokeWidth="5" />
        </svg>
      )
    default:
      return (
        <svg {...common}>
          <rect width="160" height="110" rx="14" fill="#c9f5e1" />
          <rect x="40" y="14" width="66" height="84" rx="6" fill="#fff" stroke="#1b2559" strokeWidth="3" />
          <path d="M52 32h42M52 44h42M52 56h30" stroke="#9aa6d8" strokeWidth="4" strokeLinecap="round" />
          <g className="art-stamp" style={{ transformOrigin: '106px 74px' }}>
            <circle cx="106" cy="74" r="18" fill="none" stroke="#34d399" strokeWidth="4" />
            <path d="M97 74l6 6 12-12" stroke="#34d399" strokeWidth="4.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        </svg>
      )
  }
}
