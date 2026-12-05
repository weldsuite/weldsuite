import { SlideView, useSlideDisplay } from '@weldsuite/slides-renderer'
import { usePortal } from '@/components/portal-context'
import type { DeckSlide, LoadedDeck } from '@/lib/deck'

interface SlideStageProps {
  deck: LoadedDeck
  slide: DeckSlide | undefined
  /** The deck's revision: a new one redraws the slide. */
  revision: number
  resolveSrc: (src: string) => string | null
  /** Space the page keeps for its own chrome, in rem; the slide shrinks to fit the rest of the viewport. */
  reservedRem: number
  total: number
}

/**
 * One slide, drawn as SVG, with the slide's text next to it for screen
 * readers: the drawing is hidden from them, the outline is not.
 */
export function SlideStage({ deck, slide, revision, resolveSrc, reservedRem, total }: Readonly<SlideStageProps>) {
  const { t, fill } = usePortal()
  const display = useSlideDisplay(deck.presentation, slide?.id ?? '', revision, { mode: 'show' })
  const aspect = deck.width / deck.height
  return (
    <section
      aria-roledescription="slide"
      aria-label={slide ? fill(t.live.slideLabel, { number: slide.number, total }) : undefined}
      className="wp-stage"
      style={{ maxWidth: `calc((100dvh - ${reservedRem}rem) * ${aspect})` }}
    >
      <SlideView display={display} resolveSrc={resolveSrc} svgProps={{ 'aria-hidden': true }} />
      {slide ? (
        <div className="sr-only">
          <h2>{slide.title || t.live.untitledSlide}</h2>
          <h3>{t.live.textHeading}</h3>
          {slide.text.map((paragraph, i) => (
            <p key={i}>{paragraph}</p>
          ))}
        </div>
      ) : null}
    </section>
  )
}
