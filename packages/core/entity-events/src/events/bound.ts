/**
 * WeldBound (email marketing to people who opted in) entity events.
 *
 * Payloads never carry the consent IP address or user agent: those stay in
 * `bound_consent_events`. Opens and clicks are not entity events, because of
 * their volume (weldsuite-documentation/plans/weldbound.md).
 */
export const BOUND_ENTITY_EVENTS = {
  /**
   * `scheduled`: queued to send now or at a set time; `sent`: every recipient
   * was handed to the MTA; `paused`: by a member or by the automatic pause on
   * bounces and complaints.
   */
  bound_campaign: ['created', 'updated', 'deleted', 'scheduled', 'sent', 'paused', 'cancelled'],
  /**
   * A person's subscription to one topic. `subscribed` is a new subscription
   * (pending double opt-in or subscribed outright), `confirmed` the double
   * opt-in click, `cleaned` a hard bounce, `complained` a spam report.
   */
  bound_subscription: ['subscribed', 'confirmed', 'unsubscribed', 'cleaned', 'complained'],
  /** A subscription topic (`bound_topics`); `deleted` archives it. */
  bound_topic: ['created', 'updated', 'deleted'],
  bound_template: ['created', 'updated', 'deleted'],
  /** A contact import finished; the payload carries its counts. */
  bound_import: ['completed'],
  /** WeldBound's workspace settings (sender, footer, double opt-in). */
  bound_settings: ['updated'],
  /**
   * An address a member put on or took off the suppression list. Bounces,
   * complaints and erasures show as `bound_subscription` events instead.
   */
  bound_suppression: ['created', 'deleted'],
  /** A publishable key for signup forms on other sites; `deleted` revokes it. */
  bound_publishable_key: ['created', 'deleted'],
} as const;
