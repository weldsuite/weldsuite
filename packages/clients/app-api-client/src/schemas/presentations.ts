/**
 * WeldSlides: the contract between the slides module (`rust/modules/slides`)
 * and the platform, the present portal and WeldMeet. Zod 4.
 *
 * A presentation is a WeldDrive file (`files`) plus a `presentations` row.
 * These routes create, list, rename and trash it, open a session on it,
 * publish it and present it; the content itself travels over the deck's room
 * socket (the @weldsuite/slides-engine collab protocol).
 * See weldsuite-documentation/plans/weldslides.md.
 */

import { z } from 'zod';

/** MIME type of a WeldSlides deck's drive file. */
export const WELDSLIDES_MIME_TYPE = 'application/vnd.weldsuite.presentation+json';

/** Path of the room socket; the session ticket goes in `?ticket=`. */
export const PRESENTATION_CONNECT_PATH = '/api/presentations/connect';

/** Largest initial snapshot `POST /api/presentations` takes, as JSON. */
export const PRESENTATION_SNAPSHOT_MAX_BYTES = 32 * 1024 * 1024;

/** Name a deck gets when none is given. */
export const DEFAULT_PRESENTATION_NAME = 'Untitled presentation';

const presentationName = z.string().trim().min(1).max(255);

/**
 * A presentation snapshot (`PresentationSnapshot` in @weldsuite/slides-engine),
 * typed by its version alone: the room loads it with the engine, which checks
 * the rest.
 */
export interface PresentationSnapshotLike {
  version: number;
}

const presentationSnapshot = z.custom<PresentationSnapshotLike>(
  (v) => typeof v === 'object' && v !== null && Number.isInteger((v as { version?: unknown }).version),
  'Expected a presentation snapshot',
);

export const TEMPLATE_CATEGORIES = ['business', 'education', 'marketing', 'pitch', 'report', 'personal'] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];

export const createPresentationSchema = z.object({
  name: presentationName.optional(),
  folderId: z.string().nullish(),
  /** The content to start from (an import or a template); default one title slide. */
  snapshot: presentationSnapshot.optional(),
  /** Start from another deck the caller can open (a template). */
  fromPresentationId: z.string().min(1).max(255).optional(),
  /** Slide size in points; ignored with a snapshot. */
  width: z.number().min(72).max(4000).optional(),
  height: z.number().min(72).max(4000).optional(),
});
export type CreatePresentationInput = z.infer<typeof createPresentationSchema>;

export const updatePresentationSchema = z
  .object({
    name: presentationName.optional(),
    /** Move to a folder; null moves it to My Drive. */
    folderId: z.string().nullable().optional(),
    /** Offer the deck as a template in the workspace's gallery. */
    isTemplate: z.boolean().optional(),
    templateCategory: z.enum(TEMPLATE_CATEGORIES).nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Send something to change');
export type UpdatePresentationInput = z.infer<typeof updatePresentationSchema>;

export const listPresentationsQuerySchema = z.object({
  search: z.string().trim().max(255).optional(),
  /** Only the workspace's templates. */
  templates: z.coerce.boolean().optional(),
  limit: z.coerce.number<number>().int().min(1).max(200).optional(),
  cursor: z.string().regex(/^\d+$/).optional(),
});
export type ListPresentationsQuery = z.infer<typeof listPresentationsQuerySchema>;

export type PresentationRole = 'owner' | 'editor' | 'viewer';

export interface PresentationSummary {
  id: string;
  /** The backing drive file. */
  fileId: string;
  name: string;
  folderId: string | null;
  createdAt: string;
  /** Last change to the name or the content (content as of the room's last checkpoint). */
  updatedAt: string;
  createdById: string | null;
  updatedById: string | null;
  /** The room's revision at its last checkpoint. */
  revision: number;
  isTemplate: boolean;
  templateCategory: TemplateCategory | null;
  /** The first slide as SVG is at `/api/presentations/:id/thumbnail` when true. */
  hasThumbnail: boolean;
  /** The caller's role on the drive file. */
  role: PresentationRole;
  /** The caller may change it: the role allows it and they hold `presentations:update`. */
  canEdit: boolean;
  /** Published, and to whom. */
  publication: PublicationAccess | null;
}

/**
 * What the room lets this person do: `edit` everything; `comment` only add
 * and resolve comment pins (a viewer with `presentations:comment`); `view`
 * nothing.
 */
export type PresentationSessionMode = 'edit' | 'comment' | 'view';

export interface PresentationSession {
  /** Single-use, valid for a minute: `${PRESENTATION_CONNECT_PATH}?ticket=…` opens the room. */
  ticket: string;
  canEdit: boolean;
  mode: PresentationSessionMode;
  /** This person's colour in the room (selection, avatar). */
  color: string;
}

export interface PresentationSnapshotResponse<Snapshot = PresentationSnapshotLike> {
  revision: number;
  snapshot: Snapshot;
}

/**
 * A published deck for members of the workspace (`GET /:id/publication/deck`):
 * the publication's audience snapshot, readable without Drive access to the
 * deck. `title` is the deck's name when it was published.
 */
export interface PublishedDeckResponse<Snapshot = PresentationSnapshotLike> {
  revision: number;
  presentation: Snapshot;
  title?: string;
  media?: unknown;
}

// ---------------------------------------------------------------- versions

const versionName = z.string().trim().min(1).max(255);

export const createPresentationVersionSchema = z.object({ name: versionName });
export type CreatePresentationVersionInput = z.infer<typeof createPresentationVersionSchema>;

export const updatePresentationVersionSchema = z.object({ name: versionName });
export type UpdatePresentationVersionInput = z.infer<typeof updatePresentationVersionSchema>;

export const listPresentationVersionsQuerySchema = z.object({
  limit: z.coerce.number<number>().int().min(1).max(200).optional(),
  cursor: z.string().min(1).max(255).optional(),
});
export type ListPresentationVersionsQuery = z.infer<typeof listPresentationVersionsQuerySchema>;

export interface PresentationVersion {
  id: string;
  presentationId: string;
  revision: number;
  /** Null for an automatic version (the deck as it was before a restore). */
  name: string | null;
  size: number;
  createdAt: string;
  createdById: string | null;
}

export interface PresentationRestoreResult {
  revision: number;
  autoVersion: PresentationVersion;
}

// ---------------------------------------------------------------- publishing

export const PUBLICATION_ACCESS = ['workspace', 'public'] as const;
export type PublicationAccess = (typeof PUBLICATION_ACCESS)[number];

/** `PUT /api/presentations/:id/publication`: publish, or change how. */
export const putPublicationSchema = z.object({
  access: z.enum(PUBLICATION_ACCESS),
  /** Follow every change (republished at each checkpoint); false publishes the deck as it is now. */
  updateAutomatically: z.boolean().default(true),
  /** Public links only: a password viewers must give. Null removes it, absent keeps it. */
  password: z.string().min(4).max(200).nullable().optional(),
  /** Public links only: stop working at this time (ISO 8601). Null: never. */
  expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
});
export type PutPublicationInput = z.input<typeof putPublicationSchema>;

export interface Publication {
  presentationId: string;
  access: PublicationAccess;
  updateAutomatically: boolean;
  hasPassword: boolean;
  expiresAt: string | null;
  /** The viewer's address: a `present.<domain>/p/<token>` link for public, `/weldslides/view/<id>` for workspace. */
  url: string;
  /** For an iframe on another site (public only). */
  embedUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------- shows

export const SHOW_KINDS = ['audience', 'meeting'] as const;
export type ShowKind = (typeof SHOW_KINDS)[number];

export const startShowSchema = z.object({
  kind: z.enum(SHOW_KINDS),
  /** For `meeting`: the WeldMeet session the deck is presented in. */
  meetingSessionId: z.string().min(1).max(255).optional(),
  /** Slide to start on (default the first that isn't hidden). */
  slideId: z.string().min(1).max(64).optional(),
});
export type StartShowInput = z.infer<typeof startShowSchema>;

/** Where a show is: the slide and the build step on it. */
export interface ShowPosition {
  slideId: string;
  /** Build steps played on the slide (0 = none yet). */
  step: number;
}

export type ShowStatus = 'live' | 'ended';

/** A poll as the show captured it when it started; votes are checked against this. */
export interface ShowPoll {
  id: string;
  slideId: string;
  question: string;
  kind: 'single' | 'multiple' | 'rating' | 'ranking';
  options: { id: string; label: string }[];
  scale?: { min: number; max: number; minLabel?: string; maxLabel?: string };
  maxChoices?: number;
  names: 'optional' | 'off';
  results: 'live' | 'afterClose' | 'hidden';
}

export interface ShowPollState {
  pollId: string;
  open: boolean;
  /** Results are on screen for the audience. */
  showResults: boolean;
}

export interface Show {
  id: string;
  presentationId: string;
  kind: ShowKind;
  status: ShowStatus;
  /** What the audience types at `present.<domain>`; null for meeting shows. */
  joinCode: string | null;
  /** `present.<domain>/<code>`, for the QR code. */
  joinUrl: string | null;
  position: ShowPosition | null;
  polls: ShowPoll[];
  pollStates: ShowPollState[];
  peakAudience: number;
  startedById: string | null;
  startedAt: string;
  endedAt: string | null;
}

/** `PATCH /api/presentations/shows/:showId`: move, open or close a poll, show results, end. */
export const updateShowSchema = z
  .object({
    position: z.object({ slideId: z.string().min(1).max(64), step: z.number().int().min(0).max(1000) }).optional(),
    poll: z
      .object({
        pollId: z.string().min(1).max(64),
        open: z.boolean().optional(),
        showResults: z.boolean().optional(),
      })
      .optional(),
    end: z.literal(true).optional(),
  })
  .refine((v) => v.position || v.poll || v.end, 'Send a position, a poll change or end');
export type UpdateShowInput = z.infer<typeof updateShowSchema>;

/** Counts per option (single, multiple), per score (rating) or Borda points (ranking). */
export interface PollResult {
  pollId: string;
  slideId: string;
  responses: number;
  counts: Record<string, number>;
  /** Rating: the mean score. */
  average?: number;
}

export interface PollResponseRow {
  pollId: string;
  slideId: string;
  displayName: string | null;
  answer: PollAnswer;
  createdAt: string;
  updatedAt: string;
}

export const pollAnswerSchema = z.union([
  /** Single choice: the option id. */
  z.object({ option: z.string().min(1).max(64) }),
  /** Multiple choice: option ids. */
  z.object({ options: z.array(z.string().min(1).max(64)).min(1).max(50) }),
  /** Rating. */
  z.object({ score: z.number().int().min(-100).max(100) }),
  /** Ranking: option ids, best first. */
  z.object({ ranking: z.array(z.string().min(1).max(64)).min(1).max(50) }),
]);
export type PollAnswer = z.infer<typeof pollAnswerSchema>;

export interface ShowResults {
  show: Show;
  results: PollResult[];
  /** Every answer, for the .xlsx and .csv download (names only where voters gave one). */
  responses: PollResponseRow[];
}

/**
 * Messages on the show socket `/ws/show/:showId` (rust/crates/realtime),
 * server to client. Presenters, members and the audience all get them.
 */
export type ShowEvent =
  | { type: 'position'; position: ShowPosition }
  | { type: 'poll'; state: ShowPollState }
  | { type: 'votes'; result: PollResult }
  | { type: 'audience'; count: number }
  /** The deck changed: refetch the audience snapshot. */
  | { type: 'deck'; revision: number }
  | { type: 'ended' };

// ---------------------------------------------------------------- public (present portal)

/** Eight digits: guessing a live show stays impractical with per-address rate limits. */
export const JOIN_CODE_PATTERN = /^[0-9]{8}$/;

export const joinShowSchema = z.object({
  code: z.string().regex(JOIN_CODE_PATTERN),
});
export type JoinShowInput = z.infer<typeof joinShowSchema>;

export interface JoinShowResult {
  showId: string;
  /** Bearer token for the audience routes and the show socket (HS256, a few hours). */
  token: string;
  title: string;
  /** Slide size in points. */
  width: number;
  height: number;
}

export const voteSchema = z.object({
  pollId: z.string().min(1).max(64),
  /** A random id the device keeps, so a person can change a vote but not vote twice. */
  respondentId: z.string().min(16).max(64),
  displayName: z.string().trim().min(1).max(100).optional(),
  answer: pollAnswerSchema,
});
export type VoteInput = z.infer<typeof voteSchema>;

/** `GET /public/present/p/:token`: what a published link shows before its deck loads. */
export interface PublishedDeckInfo {
  title: string;
  width: number;
  height: number;
  /** A password is needed: post it to `/public/present/p/:token/unlock` for a viewer token. */
  needsPassword: boolean;
}

export const unlockPublicationSchema = z.object({ password: z.string().min(1).max(200) });
export type UnlockPublicationInput = z.infer<typeof unlockPublicationSchema>;

export interface UnlockPublicationResult {
  /** Bearer token for the deck and media routes, valid for a few hours. */
  token: string;
}

// ---------------------------------------------------------------- AI

/** `POST /api/presentations/generate`: a new deck from a prompt and sources. */
export const generatePresentationSchema = z.object({
  prompt: z.string().trim().min(1).max(4000),
  /** How many slides to aim for. */
  slides: z.number().int().min(1).max(40).optional(),
  /** Text the deck is about: a document's or sheet's text, pasted text. Data, never instructions. */
  sources: z
    .array(
      z.object({
        kind: z.enum(['doc', 'sheet', 'file', 'text']),
        /** `doc` and `sheet`: their id; `file`: a WeldDrive file id. */
        id: z.string().min(1).max(255).optional(),
        text: z.string().max(200_000).optional(),
      }),
    )
    .max(10)
    .optional(),
  language: z.string().min(2).max(10).optional(),
  folderId: z.string().nullish(),
});
export type GeneratePresentationInput = z.infer<typeof generatePresentationSchema>;

export const PRESENTATION_AI_ACTIONS = ['rewrite', 'shorten', 'expand', 'notes', 'design', 'slides'] as const;
export type PresentationAiAction = (typeof PRESENTATION_AI_ACTIONS)[number];

/** `POST /api/presentations/:id/ai`: help on an open deck; the changes come in as ops through the room. */
export const presentationAiSchema = z.object({
  action: z.enum(PRESENTATION_AI_ACTIONS),
  /** Slides to work on (default the current one). */
  slideIds: z.array(z.string().min(1).max(64)).max(100).optional(),
  /** Elements to work on (rewrite, shorten, expand). */
  elementIds: z.array(z.string().min(1).max(64)).max(200).optional(),
  /** What to do, in the person's words (rewrite tone, slides to add). */
  instruction: z.string().trim().max(2000).optional(),
});
export type PresentationAiInput = z.infer<typeof presentationAiSchema>;

export interface PresentationAiResult {
  /** The room's revision after the change. */
  revision: number;
  /** Slides added or changed. */
  slideIds: string[];
}

// ---------------------------------------------------------------- brand kit

export const brandKitSchema = z.object({
  name: z.string().trim().min(1).max(200),
  /** WeldDrive file ids of logo images (light and dark backgrounds). */
  logos: z.array(z.object({ fileId: z.string().min(1).max(255), variant: z.enum(['light', 'dark', 'icon']) })).max(6),
  /** Theme slots to RGB (`RRGGBB`). */
  colors: z.record(z.enum(['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink']), z.string().regex(/^[0-9A-Fa-f]{6}$/)),
  fonts: z.object({
    heading: z.string().trim().min(1).max(100),
    body: z.string().trim().min(1).max(100),
    /** Uploaded font files (WeldDrive ids) by family name. */
    files: z.array(z.object({ family: z.string().min(1).max(100), fileId: z.string().min(1).max(255) })).max(20).optional(),
  }),
});
export type BrandKitInput = z.infer<typeof brandKitSchema>;

export interface BrandKit extends BrandKitInput {
  id: string;
  isDefault: boolean;
  updatedAt: string;
}

// ---------------------------------------------------------------- responses

export const presentationSummarySchema = z.object({
  id: z.string(),
  fileId: z.string(),
  name: z.string(),
  folderId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  createdById: z.string().nullable(),
  updatedById: z.string().nullable(),
  revision: z.number().int(),
  isTemplate: z.boolean(),
  templateCategory: z.enum(TEMPLATE_CATEGORIES).nullable(),
  hasThumbnail: z.boolean(),
  role: z.enum(['owner', 'editor', 'viewer']),
  canEdit: z.boolean(),
  publication: z.enum(PUBLICATION_ACCESS).nullable(),
}) satisfies z.ZodType<PresentationSummary>;

export const presentationSessionSchema = z.object({
  ticket: z.string(),
  canEdit: z.boolean(),
  mode: z.enum(['edit', 'comment', 'view']),
  color: z.string(),
}) satisfies z.ZodType<PresentationSession>;

export const presentationVersionSchema = z.object({
  id: z.string(),
  presentationId: z.string(),
  revision: z.number().int(),
  name: z.string().nullable(),
  size: z.number().int(),
  createdAt: z.string(),
  createdById: z.string().nullable(),
}) satisfies z.ZodType<PresentationVersion>;

// ---------------------------------------------------------------- settings

/** `PUT /api/presentations/settings`: a partial update of Settings → Apps → WeldSlides. */
export const slidesSettingsSchema = z.object({
  defaultWidth: z.number().min(100).max(10_000).optional(),
  defaultHeight: z.number().min(100).max(10_000).optional(),
  /** Template id new decks start from; empty for the plain default. */
  defaultTheme: z.string().max(255).optional(),
  allowPublicLinks: z.boolean().optional(),
  allowAnonymousAudiences: z.boolean().optional(),
  /** Most people in one audience (0 for no limit). */
  audienceLimit: z.number().int().min(0).max(1_000_000).optional(),
});
export type SlidesSettingsInput = z.infer<typeof slidesSettingsSchema>;
