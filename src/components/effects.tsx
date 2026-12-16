import { useInView } from 'motion/react'
import { type ReactNode, useRef } from 'react'

import { parseFigure } from '../lib/figure'

import BlurText from './reactbits/BlurText'
import CountUp from './reactbits/CountUp'
import DecryptedText from './reactbits/DecryptedText'
import Magnet from './reactbits/Magnet'
import ScrollVelocity from './reactbits/ScrollVelocity'
import SplitFlapText from './reactbits/SplitFlapText'

/*
  FADEC's wrappers around the vendored React Bits components (src/components/reactbits).
  Pages use these, never the raw components, so every effect carries the same
  editorial settings: short, played once, no colour changes, no glow.

  Accessibility contract, kept by every wrapper:
  - prefers-reduced-motion shows the final text at once (each React Bits component
    checks it; BlurText was patched to render plain text).
  - screen readers get the real text once: the animated glyphs are aria-hidden.
*/

/** A heading's words settle in from a soft blur. Plays once, on load. */
export function AnimatedHeading({ text, className }: { text: string; className?: string }) {
  return <BlurText text={text} trigger="load" animateBy="words" direction="bottom" blur={6} distance={14} delay={45} stepDuration={0.3} className={className} />
}

/**
 * Counts up to a figure once it scrolls into view. Accepts numbers and simple figure
 * strings like "1,600", "94%" or "£8,400"; anything else (a ratio like "1:9", a dash,
 * "Not tracked") is rendered as it is, unanimated.
 */
export function AnimatedFigure({ value, className, duration = 1.4 }: { value: string | number; className?: string; duration?: number }) {
  const parsed = parseFigure(value)
  if (!parsed) return <span className={className}>{value}</span>
  return <CountUp to={parsed.to} prefix={parsed.prefix} suffix={parsed.suffix} separator={parsed.separator} decimals={parsed.decimals} duration={duration} className={className} />
}

/** Short mono text that resolves from scrambled characters when it scrolls into view. */
export function DecodedText({ text, className }: { text: string; className?: string }) {
  return (
    <DecryptedText
      text={text}
      animateOn="view"
      sequential
      speed={28}
      revealDirection="start"
      characters="ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
      parentClassName={className}
      encryptedClassName="text-faint"
    />
  )
}

/**
 * A departure-board line that flips through to its text once, when it first scrolls
 * into view. Minimal tiles: no gradients. Until then the same text sits invisible,
 * so the layout does not jump.
 */
export function DepartureBoard({ text, className, color = 'currentColor', fontSize = 22 }: { text: string; className?: string; color?: string; fontSize?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const seen = useInView(ref, { once: true, amount: 0.6 })
  return (
    <div ref={ref} className={className}>
      {seen ? (
        <SplitFlapText text={text.toUpperCase()} tileStyle="minimal" loop={false} intro textColor={color} fontSize={fontSize} gap={2} flipDuration={0.09} stagger={0.025} flipsPerChar={5} />
      ) : (
        <>
          <span className="sr-only">{text}</span>
          <span aria-hidden className="invisible block font-mono uppercase" style={{ fontSize, lineHeight: 1.08 }}>
            {text}
          </span>
        </>
      )}
    </div>
  )
}

/** A gentle pull toward the pointer for a primary call to action. Mouse and trackpad only. */
export function MagneticAction({ children }: { children: ReactNode }) {
  return (
    <Magnet padding={40} magnetStrength={5} maxOffset={8}>
      {children}
    </Magnet>
  )
}

/** A slow, decorative ticker. Hidden from screen readers: its words are already on the page. */
export function Ticker({ items, className }: { items: string[]; className?: string }) {
  return (
    <div aria-hidden className={className}>
      <ScrollVelocity
        texts={[items.join('   ·   ') + '   ·   ']}
        velocity={22}
        numCopies={4}
        velocityMapping={{ input: [0, 1000], output: [0, 2] }}
        className="font-display font-normal text-[26px] leading-none tracking-[-0.01em] text-muted md:text-[34px]"
        scrollerClassName="flex whitespace-nowrap"
        parallaxClassName="relative overflow-hidden py-5"
        fadeEdges
      />
    </div>
  )
}
