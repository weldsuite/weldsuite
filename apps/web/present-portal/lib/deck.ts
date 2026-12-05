/**
 * An audience snapshot as the pages use it: the model to draw slides from,
 * the slides in order with their text (for screen readers), the polls it
 * holds and the pictures it shows.
 */
import { Presentation, mediaRefs, outline, pollManifest, type PresentationSnapshot } from '@weldsuite/slides-engine'
import type { ShowPoll } from '@weldsuite/app-api-client/schemas/presentations'

export interface DeckSlide {
  id: string
  /** Position among the slides shown, from 1. */
  number: number
  title: string
  /** The slide's other text, one entry per element. */
  text: string[]
}

export interface LoadedDeck {
  presentation: Presentation
  slides: DeckSlide[]
  polls: ShowPoll[]
  /** WeldDrive file ids of the pictures and media. */
  mediaIds: string[]
  width: number
  height: number
}

export function loadDeck(snapshot: PresentationSnapshot): LoadedDeck {
  const presentation = Presentation.fromSnapshot(snapshot)
  const slides = outline(presentation)
    .filter((s) => !s.hidden)
    .map((s, index) => ({ id: s.id, number: index + 1, title: s.title.trim(), text: s.body.map((b) => b.text.trim()).filter(Boolean) }))
  return {
    presentation,
    slides,
    polls: pollManifest(presentation),
    mediaIds: mediaRefs(snapshot),
    width: presentation.props.width,
    height: presentation.props.height,
  }
}

/** The source of a picture as a file id: `drive:<id>` is one, anything else is not served by the portal. */
export function driveFileId(src: string): string | null {
  return src.startsWith('drive:') ? src.slice('drive:'.length) : null
}
