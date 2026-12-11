/*
  Lecture video links (M5, option A: links and embeds, no hosting).

  A teacher pastes a link to a video on a service the academy already uses.
  This module is the only place that decides how that link plays:

  - YouTube links play through the privacy-enhanced youtube-nocookie.com player;
  - Vimeo links play through player.vimeo.com with Do Not Track on;
  - Google Drive file links play through Drive's own /preview page;
  - any other https link is offered to students as a link that opens in a new tab.

  The embed URL is rebuilt from the video id alone, so nothing else in a
  pasted link (tracking parameters, script, other paths) reaches the frame.
*/
import type { LectureVideoDTO } from '../contracts/lectures'

export const VIDEO_URL_MAX = 500

export type VideoLinkCheck = { ok: true; url: string; video: LectureVideoDTO } | { ok: false; error: string }

const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com'])
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/
const VIMEO_HOSTS = new Set(['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'])
const DRIVE_ID = /^[A-Za-z0-9_-]{10,200}$/

/** "1h2m3s", "95s" or "95" as whole seconds, or null. */
function startSeconds(value: string | null): number | null {
  if (!value) return null
  if (/^\d{1,6}$/.test(value)) return Number(value)
  const m = /^(?:(\d{1,2})h)?(?:(\d{1,3})m)?(?:(\d{1,5})s)?$/.exec(value)
  if (!m || (!m[1] && !m[2] && !m[3])) return null
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)
}

function youtubeId(url: URL): string | null {
  if (url.hostname === 'youtu.be') return url.pathname.split('/')[1] ?? null
  if (!YOUTUBE_HOSTS.has(url.hostname)) return null
  if (url.pathname === '/watch') return url.searchParams.get('v')
  const [, first, second] = url.pathname.split('/')
  if (first && ['embed', 'shorts', 'live', 'v'].includes(first)) return second ?? null
  return null
}

function youtube(url: URL): LectureVideoDTO | null {
  const id = youtubeId(url)
  if (!id || !YOUTUBE_ID.test(id)) return null
  const embed = new URL(`https://www.youtube-nocookie.com/embed/${id}`)
  embed.searchParams.set('rel', '0')
  const start = startSeconds(url.searchParams.get('t') ?? url.searchParams.get('start'))
  if (start) embed.searchParams.set('start', String(start))
  return { kind: 'EMBED', provider: 'YOUTUBE', embedUrl: embed.toString(), sourceUrl: url.toString() }
}

function vimeo(url: URL): LectureVideoDTO | null {
  if (!VIMEO_HOSTS.has(url.hostname)) return null
  const parts = url.pathname.split('/').filter(Boolean)
  let id: string | undefined
  let hash: string | null = null
  if (url.hostname === 'player.vimeo.com') {
    if (parts[0] !== 'video') return null
    id = parts[1]
    hash = url.searchParams.get('h')
  } else {
    // vimeo.com/123456789, or vimeo.com/123456789/abcdef0123 for an unlisted video.
    id = parts[0]
    hash = parts[1] ?? null
  }
  if (!id || !/^\d{1,12}$/.test(id)) return null
  if (hash !== null && !/^[0-9a-f]{6,20}$/i.test(hash)) return null
  const embed = new URL(`https://player.vimeo.com/video/${id}`)
  if (hash) embed.searchParams.set('h', hash)
  embed.searchParams.set('dnt', '1')
  return { kind: 'EMBED', provider: 'VIMEO', embedUrl: embed.toString(), sourceUrl: url.toString() }
}

function drive(url: URL): LectureVideoDTO | null {
  if (url.hostname !== 'drive.google.com') return null
  const parts = url.pathname.split('/').filter(Boolean)
  const id = parts[0] === 'file' && parts[1] === 'd' ? parts[2] : url.pathname === '/open' ? url.searchParams.get('id') : null
  if (!id || !DRIVE_ID.test(id)) return null
  return { kind: 'EMBED', provider: 'DRIVE', embedUrl: `https://drive.google.com/file/d/${id}/preview`, sourceUrl: url.toString() }
}

/** How a saved link plays. Assumes the link already passed checkVideoLink. */
export function videoFor(saved: string | null): LectureVideoDTO | null {
  if (!saved) return null
  const checked = checkVideoLink(saved)
  return checked.ok ? checked.video : null
}

/** Validates a pasted link and works out how it will play. */
export function checkVideoLink(raw: string): VideoLinkCheck {
  const text = raw.trim()
  if (!text) return { ok: false, error: 'Paste a video link, or clear the field.' }
  if (text.length > VIDEO_URL_MAX) return { ok: false, error: `Video links are limited to ${VIDEO_URL_MAX} characters.` }
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return { ok: false, error: 'Enter a full link that starts with https://' }
  }
  if (url.protocol !== 'https:') return { ok: false, error: 'Video links must start with https://' }
  if (url.username || url.password) return { ok: false, error: 'Video links cannot carry a user name or password.' }
  const video = youtube(url) ?? vimeo(url) ?? drive(url) ?? { kind: 'LINK' as const, sourceUrl: url.toString(), host: url.hostname }
  return { ok: true, url: url.toString(), video }
}
