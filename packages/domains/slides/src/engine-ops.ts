/**
 * The engine work the WeldSlides routes need without a room, as functions
 * the Rust backend calls (slides-interface: SLIDE_ENGINE): collab-rooms
 * serves them as the `SLIDE_ENGINE` binding.
 *
 * A deck travels as the JSON text the room hands over (`snapshot().json`),
 * and a new deck comes back as the gzipped checkpoint `writeSnapshot`
 * (room/snapshot.ts) stores, so Rust never parses a deck.
 */

import {
  Presentation,
  applyBrandKit,
  applyOp,
  applySpec,
  deckText,
  isNoop,
  isWellFormedSnapshot,
  newPresentation as engineNewPresentation,
  outline as deckOutline,
  parseDeckSpec,
  pollManifest,
  presentationFromSpec,
  renderSlideSvg,
  type BrandKitLike,
  type DeckSpec,
  type Op,
  type OutlineSlide,
  type PollManifestEntry,
  type PresentationSnapshot,
} from '@weldsuite/slides-engine';
import { PRESENTATION_SNAPSHOT_MAX_BYTES, type GeneratePresentationInput, type PresentationAiInput } from '@weldsuite/app-api-client/schemas/presentations';
import { gzipCheckpoint } from './room/snapshot';
import { audienceObject } from './services/publications';
import { aiApply as applyAnswer, aiRequest as requestFor, generateRequest as generatePrompt, specFromAnswer, type AiApplied, type AiRequest } from './services/ai';

/** What a new deck may be made with: slide size (ignored for a sent snapshot) and the workspace's brand kit. */
export interface NewDeckOptions {
  width?: number;
  height?: number;
  brandKit?: BrandKitLike | null;
}

export type Checkpoint = { ok: true; checkpoint: Uint8Array };
export type NewDeck = Checkpoint | { ok: false; reason: 'too_large' | 'invalid_snapshot' };
export type SpecDeck = (Checkpoint & { slides: number; title: string | null }) | { ok: false; reason: 'invalid_spec' };
export type SpecOps = { ok: true; op: Op; slides: string[] } | { ok: false; reason: 'invalid_spec' };

/** Slide sizes the contract allows (createPresentationSchema). */
const MIN_SIZE = 72;
const MAX_SIZE = 4000;
/** Widest render: past it an SVG only gets bigger. */
const MAX_RENDER_WIDTH = 4096;

function size(v: number | undefined): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(MAX_SIZE, Math.max(MIN_SIZE, v)) : undefined;
}

function sizeOf(options: NewDeckOptions | null | undefined): { width?: number; height?: number } {
  const width = size(options?.width);
  const height = size(options?.height);
  return { ...(width ? { width } : {}), ...(height ? { height } : {}) };
}

function deckOf(liveJson: string): Presentation {
  return Presentation.fromSnapshot(JSON.parse(liveJson) as PresentationSnapshot);
}

/** Puts the brand kit on a new deck (applied directly: a new deck has no history to undo into). */
function brand(p: Presentation, kit: BrandKitLike | null | undefined): Presentation {
  if (!kit) return p;
  const op = applyBrandKit(p, kit);
  if (!isNoop(op)) applyOp(p, op);
  p.version = 0;
  return p;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * `POST /api/presentations`' starting content: a new deck (one title slide),
 * or the snapshot the client sent (an import, a template) checked and made
 * canonical. The snapshot comes as the JSON text the client sent.
 */
async function newPresentation(sentJson: string | null, options: NewDeckOptions | null): Promise<NewDeck> {
  if (sentJson === null || sentJson === undefined) {
    return { ok: true, checkpoint: await gzipCheckpoint(brand(engineNewPresentation(sizeOf(options)), options?.brandKit).toSnapshot()) };
  }
  if (sentJson.length > PRESENTATION_SNAPSHOT_MAX_BYTES) return { ok: false, reason: 'too_large' };
  const sent = parseJson(sentJson);
  if (!isWellFormedSnapshot(sent)) return { ok: false, reason: 'invalid_snapshot' };
  let p: Presentation;
  try {
    p = Presentation.fromSnapshot(sent);
  } catch {
    return { ok: false, reason: 'invalid_snapshot' };
  }
  p.version = 0;
  return { ok: true, checkpoint: await gzipCheckpoint(brand(p, options?.brandKit).toSnapshot()) };
}

/** A copy of another deck's live content (`fromPresentationId`): comment pins and discussions stay behind, speaker notes come along. */
async function copyPresentation(liveJson: string): Promise<Checkpoint> {
  const snapshot = JSON.parse(liveJson) as PresentationSnapshot;
  const nodes = snapshot.nodes.filter((n) => n.kind !== 'comment');
  const text = { ...snapshot.text };
  delete text.comments;
  return { ok: true, checkpoint: await gzipCheckpoint({ ...snapshot, nodes, text }) };
}

/**
 * `GET /api/presentations/:id/render?slide=`: one slide as SVG. `slide` is a
 * slide id or the index among shown slides (null: the first shown slide);
 * `width` in pixels (null: the slide's width in points). Null when there is
 * no such slide.
 */
function render(liveJson: string, slide: string | number | null, width: number | null): { svg: string } | null {
  const p = deckOf(liveJson);
  const w = typeof width === 'number' && Number.isFinite(width) ? Math.min(MAX_RENDER_WIDTH, Math.max(16, Math.round(width))) : undefined;
  const target = typeof slide === 'number' ? Math.max(0, Math.floor(slide)) : (slide ?? 0);
  const svg = renderSlideSvg(p, target, w ? { width: w } : {});
  return svg === null ? null : { svg };
}

/** Slide titles, text and notes by element id (WeldAgent's `read_presentation`, MCP). */
function outline(liveJson: string): OutlineSlide[] {
  return deckOutline(deckOf(liveJson));
}

/** The deck as plain text (search, AI), with speaker notes when asked. Hidden slides count: their text is still the deck's. */
function text(liveJson: string, options: { notes?: boolean } | null): { text: string } {
  return { text: deckText(deckOf(liveJson), { notes: !!options?.notes, hidden: true }) };
}

/** What an audience sees (a show's snapshot), as JSON text, and the WeldDrive files it shows. */
function audience(liveJson: string): { json: string; media: string[] } {
  const { presentation, media } = audienceObject(JSON.parse(liveJson) as PresentationSnapshot, 0);
  return { json: JSON.stringify(presentation), media };
}

/** The polls a show captures when it starts (`ShowPoll[]`). */
function polls(liveJson: string): PollManifestEntry[] {
  return pollManifest(deckOf(liveJson));
}

function titleOf(spec: DeckSpec): string | null {
  return spec.title ?? spec.slides.find((s) => s.title)?.title ?? null;
}

async function deckFromSpec(spec: DeckSpec, options: NewDeckOptions | null): Promise<SpecDeck> {
  const p = brand(presentationFromSpec(spec, sizeOf(options)), options?.brandKit);
  return { ok: true, checkpoint: await gzipCheckpoint(p.toSnapshot()), slides: p.slides().length, title: titleOf(spec) };
}

/** A new deck from a deck spec (WeldAgent's `create_presentation`, MCP). */
async function fromSpec(specJson: string, options: NewDeckOptions | null): Promise<SpecDeck> {
  const spec = parseDeckSpec(parseJson(specJson));
  if (!spec) return { ok: false, reason: 'invalid_spec' };
  return deckFromSpec(spec, options);
}

/**
 * The op that adds a deck spec's slides to the live deck after slide
 * `after` (null, or a slide that is gone: at the end), for `applyOps`.
 */
function specOps(liveJson: string, specJson: string, after: string | null): SpecOps {
  const spec = parseDeckSpec(parseJson(specJson));
  if (!spec) return { ok: false, reason: 'invalid_spec' };
  const p = deckOf(liveJson);
  const placed = applySpec(p, spec, after && p.get(after, 'slide') ? { after } : {});
  return { ok: true, op: placed.op, slides: placed.slides };
}

/** `POST /api/presentations/:id/ai` before the model: what to ask it, or why not. */
function aiRequest(liveJson: string, input: PresentationAiInput): AiRequest {
  return requestFor(deckOf(liveJson), input);
}

/** `POST /api/presentations/:id/ai` after the model: the op to commit (null for none), a summary and the slides it touches. */
function aiApply(liveJson: string, input: PresentationAiInput, answer: string): AiApplied {
  return applyAnswer(deckOf(liveJson), input, answer);
}

/** `POST /api/presentations/generate` before the model. `sources`: the text of the request's sources, resolved by the caller. */
function generateRequest(input: GeneratePresentationInput, sources: { name: string; text: string }[]): { system: string; prompt: string } {
  return generatePrompt(input, sources ?? []);
}

/** `POST /api/presentations/generate` after the model: the new deck, as `fromSpec`. */
async function generateApply(answer: string, options: NewDeckOptions | null): Promise<SpecDeck> {
  const spec = specFromAnswer(answer);
  if (!spec) return { ok: false, reason: 'invalid_spec' };
  return deckFromSpec(spec, options);
}

export const slideEngine = {
  newPresentation,
  copyPresentation,
  render,
  outline,
  text,
  audience,
  polls,
  fromSpec,
  specOps,
  aiRequest,
  aiApply,
  generateRequest,
  generateApply,
};

/** `slideEngine` shaped as a namespace binding (`ns.get(ns.idFromName(name))[method]`). */
export function slideEngineNamespace() {
  return { idFromName: (name: string) => ({ name }), get: () => slideEngine };
}
