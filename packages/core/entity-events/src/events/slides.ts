/**
 * WeldSlides entity events. A presentation is also a drive file, so creating,
 * renaming and trashing one emits the matching `file` event as well.
 */
export const SLIDES_ENTITY_EVENTS = {
  /**
   * `updated`: its name, its content (reported when the deck's room
   * checkpoints, not once per edit) or its publication changed.
   */
  presentation: ['created', 'updated', 'deleted'],
  /**
   * A saved version of a deck (`presentation_versions`): `created` when
   * someone names one or a restore saves the deck as it was, `updated` when
   * it is renamed.
   */
  presentation_version: ['created', 'updated'],
  /**
   * A time a deck was presented to an audience or in a meeting
   * (`presentation_shows`): `updated` when a poll opens or closes, `ended`
   * when the presenter ends it or it expires.
   */
  presentation_show: ['created', 'updated', 'ended'],
  /**
   * An audience answer to a poll during a show
   * (`presentation_poll_responses`); `updated` when the respondent changes it.
   */
  presentation_poll_response: ['created', 'updated'],
  /**
   * WeldSlides' workspace settings (`/api/presentations/settings`): default
   * slide size and theme, public links, anonymous audiences, audience limit.
   * The entity id is the workspace.
   */
  presentation_settings: ['updated'],
} as const;
